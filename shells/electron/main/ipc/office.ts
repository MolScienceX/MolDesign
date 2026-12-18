import { clipboard } from 'electron'
import { createHash } from 'node:crypto'
import { MAX_DOCUMENT_BYTES } from '../documentManager'
import { closeOleSession, commitOleSession, readOleSession } from '../ole/oleIpcClient'
import { checkOfficeInsertPaths } from '../officeAuthorization'
import { BUILD_DIAGNOSTICS } from '../../shared/buildFlags'
import { assertString, handle } from './handle'
import { isAuthorizedPath } from './files'
import {
  copyToOffice,
  insertOffice,
  inspectClipboard,
  inspectEmf,
  inspectOffice,
  officeCopyCount,
  readKetClipboard,
  writeTextClipboard,
  type OfficeCopyPayload,
  type OfficeInsertPayload,
} from '../officeService'

const MAX_CLIPBOARD_BYTES = 16 * 1024 * 1024
const RAW_KET_TYPE = 'electron application/osclipboard;format="KET"'

async function clipboardFingerprint(expectedKet?: string): Promise<string | null> {
  const expected = expectedKet === undefined ? undefined : Buffer.from(expectedKet)
  const items = await clipboard.read()
  const hash = createHash('sha256')
  let ketCount = 0
  let matchesExpected = false
  for (const item of items) {
    hash.update(JSON.stringify([...item.types].sort()))
    if (item.types.includes('text/plain')) {
      const text = await item.getType('text/plain')
      if (text.size > MAX_CLIPBOARD_BYTES) throw new RangeError('剪贴板文本超过 16 MiB 限制')
      hash.update(`text:${text.size}:`).update(Buffer.from(await text.arrayBuffer()))
    }
    if (item.types.includes(RAW_KET_TYPE)) {
      const ket = await item.getType(RAW_KET_TYPE)
      // Match the native reader's UTF-8 payload limit and its optional NUL delimiter.
      const bytes = Buffer.from(await ket.slice(0, MAX_CLIPBOARD_BYTES + 1).arrayBuffer())
      const delimiter = bytes.indexOf(0)
      const payload = delimiter < 0 ? bytes : bytes.subarray(0, delimiter)
      if (payload.byteLength > MAX_CLIPBOARD_BYTES) throw new RangeError('剪贴板 KET 内容超过 16 MiB 大小限制')
      ketCount += 1
      matchesExpected = expected?.equals(payload) ?? false
      hash.update(`ket:${payload.byteLength}:`).update(payload)
    }
  }
  if (expected !== undefined && (ketCount !== 1 || !matchesExpected)) return null
  return hash.digest('hex')
}

export function registerOfficeHandlers(): void {
  handle('office:copy', async (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new TypeError('Office 复制参数必须是对象')
    }
    return copyToOffice(payload as OfficeCopyPayload)
  })

  handle('clipboard:read-ket', () => readKetClipboard())
  handle('clipboard:fingerprint', (_event, expectedKet?: unknown) => {
    if (expectedKet !== undefined) {
      assertString(expectedKet, '剪贴板 KET')
      if (Buffer.byteLength(expectedKet, 'utf8') > MAX_CLIPBOARD_BYTES) throw new RangeError('剪贴板 KET 内容超过 16 MiB 大小限制')
    }
    return clipboardFingerprint(expectedKet)
  })
  handle('clipboard:read-text', () => clipboard.readText())
  handle('clipboard:write-text', async (_event, text: unknown) => {
    if (typeof text !== 'string') throw new TypeError('剪贴板文本必须是字符串')
    if (Buffer.byteLength(text, 'utf8') > MAX_CLIPBOARD_BYTES) throw new RangeError('剪贴板文本超过 16 MiB 限制')
    if (process.platform === 'win32') {
      await writeTextClipboard(text)
    } else {
      clipboard.clear()
      await clipboard.writeText(text)
    }
  })

  handle('office:insert', async (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new TypeError('Office 插入参数必须是对象')
    }
    const request = payload as OfficeInsertPayload
    if (request.host !== 'word' && request.host !== 'powerpoint') {
      throw new TypeError('Office 宿主仅支持 Word 或 PowerPoint')
    }
    assertString(request.documentPath, 'Office 文档路径')
    assertString(request.moleculePath, '分子文档路径')
    // S02-03：两个路径都必须来自用户对话框授权；未授权时绝不启动 helper、不读写任何文件。
    const authorization = checkOfficeInsertPaths(
      { host: request.host, documentPath: request.documentPath, moleculePath: request.moleculePath },
      isAuthorizedPath,
    )
    if (!authorization.document.authorized) {
      throw new Error('未授权的 Office 目标文档路径：请先通过“另存为”对话框选择目标文件')
    }
    if (!authorization.molecule.authorized) {
      throw new Error('未授权的分子文档路径：请先打开或保存该 .mold 文件')
    }
    await insertOffice(request)
  })

  // S04-02：诊断 IPC 只在诊断测试构建注册；生产构建经 DCE 后整个分支与通道字符串都不存在。
  if (BUILD_DIAGNOSTICS) {
    handle('office:inspect-clipboard', () => inspectClipboard())
    handle('office:inspect-emf', () => inspectEmf())
    handle('diagnostics:office-copy-count', () => officeCopyCount())

    handle('office:inspect', async (_event, host: unknown, documentPath: unknown) => {
      if (host !== 'word' && host !== 'powerpoint') {
        throw new TypeError('Office 宿主仅支持 Word 或 PowerPoint')
      }
      assertString(documentPath, 'Office 文档路径')
      return inspectOffice(host, documentPath)
    })
  }

  handle('ole:read', async (_event, sessionId: unknown) => {
    assertString(sessionId, 'OLE 会话标识')
    return readOleSession(sessionId)
  })

  handle('ole:commit', async (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new TypeError('OLE 保存参数必须是对象')
    }
    const request = payload as { sessionId: unknown; ket: unknown; svg: unknown }
    assertString(request.sessionId, 'OLE 会话标识')
    assertString(request.ket, 'KET 内容')
    assertString(request.svg, 'SVG 内容')
    if (Buffer.byteLength(request.ket, 'utf8') > 16 * 1024 * 1024) {
      throw new Error('KET 内容超过 16 MiB 大小限制')
    }
    if (Buffer.byteLength(request.svg, 'utf8') > MAX_DOCUMENT_BYTES) {
      throw new Error('SVG 内容超过 64 MiB 大小限制')
    }
    await commitOleSession(request.sessionId, request.ket, request.svg)
  })

  handle('ole:close', async (_event, sessionId: unknown) => {
    assertString(sessionId, 'OLE 会话标识')
    await closeOleSession(sessionId)
  })
}
