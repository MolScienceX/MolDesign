import { spawn } from 'node:child_process'
import { appendFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { copyOleObject } from './ole/oleCopyService'
import { decodeBase64 } from './binary'
import { MAX_DOCUMENT_BYTES } from './documentManager'
import { BUILD_DIAGNOSTICS } from '../shared/buildFlags'

import type { OfficeCopyRequest as OfficeCopyPayload, OfficeInsertRequest as OfficeInsertPayload } from '../../../shared/desktopContracts'
export type { OfficeCopyPayload, OfficeInsertPayload }
export type OfficeHost = OfficeInsertPayload['host']

function validateCopyPayload(payload: OfficeCopyPayload): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('Office 复制参数必须是对象')
  }
  const fields: Array<keyof OfficeCopyPayload> = [
    'CdxBase64', 'Cdxml', 'Ket', 'OleKet', 'Mol', 'Rxn', 'Smiles', 'Sdf', 'Svg',
  ]
  for (const field of fields) {
    const value = payload[field]
    if (value !== undefined && typeof value !== 'string') {
      throw new TypeError(`${field}必须是字符串`)
    }
    if (typeof value === 'string' && Buffer.byteLength(value, 'utf8') > MAX_DOCUMENT_BYTES) {
      throw new Error(`${field}超过 64 MiB 大小限制`)
    }
  }
  if (!payload.Ket || !payload.Svg) {
    throw new Error('Office 复制缺少 KET 或 SVG')
  }
  if (Buffer.byteLength(payload.Ket, 'utf8') > 16 * 1024 * 1024) {
    throw new Error('KET 内容超过 16 MiB 大小限制')
  }
  if (payload.OleKet && Buffer.byteLength(payload.OleKet, 'utf8') > 16 * 1024 * 1024) {
    throw new Error('OLE 文档内容超过 16 MiB 大小限制')
  }
  if (payload.CdxBase64 !== undefined) {
    decodeBase64(payload.CdxBase64, MAX_DOCUMENT_BYTES)
  }
}

export function officeResourcePath(fileName: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, fileName)
    : path.join(app.getAppPath(), 'resources', fileName)
}

export async function runOfficeProcess(
  executablePath: string,
  args: string[],
  payload?: object,
  timeoutMs = 120_000,
): Promise<string> {
  if (process.platform !== 'win32') {
    throw new Error('Office、OLE、EMF 和原生 Windows 对话框能力仅支持 Windows；当前平台无法执行此操作。')
  }
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), 'moldesign-office-'),
  )
  const responsePath = path.join(temporaryDirectory, 'request.json')

  try {
    if (payload) {
      await writeFile(responsePath, JSON.stringify(payload), 'utf8')
    }

    return await new Promise<string>((resolve, reject) => {
      const copy = payload !== undefined && args.length === 1 && args[0] === '/Copy'
      const command = payload ? [...args, responsePath] : args
      if (copy) command.push('/FollowPowerPoint', String(process.pid))
      const child = spawn(executablePath, command, {
        windowsHide: true,
        shell: false,
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      let timeout: NodeJS.Timeout | null = null
      const settle = (finish: () => void) => {
        if (settled) return
        settled = true
        if (timeout) clearTimeout(timeout)
        finish()
      }
      // Windows 上 child.kill() 不保证结束进程树；等 exit 后再让 finally 删临时目录，
      // 否则助手仍可能持有 request.json，留下无法清理的 %TEMP% 残留。
      if (timeoutMs > 0) {
        timeout = setTimeout(() => {
          child.kill()
          const forceTimer = setTimeout(() => {
            settle(() => reject(new Error('Office 操作超时，且助手进程未能退出，请重启应用')))
          }, 2000)
          child.once('exit', () => {
            clearTimeout(forceTimer)
            settle(() => reject(new Error('Office 操作超时，请检查 Office 是否无响应')))
          })
        }, timeoutMs)
      }

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
        // The publisher may stay alive for this clipboard only. Resolve after
        // the complete copy, without making the editor wait for a paste.
        if (copy && stdout === 'MolDesign:clipboard-ready\n') {
          child.unref()
          child.stdout.destroy()
          child.stderr.destroy()
          settle(() => resolve(''))
        }
      })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
      })
      child.on('error', (error) => settle(() => reject(error)))
      child.on('close', (code) => settle(() => {
        if (code === 0) {
          resolve(stdout.trim())
        } else {
          reject(new Error(stderr.trim() || `Office 助手退出码：${code}`))
        }
      }))
    })
  } finally {
    // Windows 上目录句柄可能比子进程晚释放：删失败时短暂重试，仍失败则保留空目录，
    // 绝不因为清理失败盖掉真正的执行结果（早期版本会把成功调用变成异常）。
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await rm(temporaryDirectory, { recursive: true, force: true })
        break
      } catch {
        if (attempt === 2) break
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
      }
    }
  }
}

const MAX_DIAGNOSTIC_BYTES = 256 * 1024

/** 诊断日志写入：超过上限时截断重写，避免长期使用把用户磁盘写满。 */
async function appendDiagnosticLine(file: string, line: string): Promise<void> {
  try {
    const details = await stat(file).catch(() => null)
    if (details && details.size > MAX_DIAGNOSTIC_BYTES) {
      await writeFile(file, line, 'utf8')
      return
    }
    await appendFile(file, line, 'utf8')
  } catch {
    // 诊断日志失败绝不能影响复制/保存主流程。
  }
}

let officeCopyAttempts = 0

/** 诊断用：记录进入 OLE/静态剪贴板管线的次数，用于验证一次 Ctrl+C 只复制一次。 */
export function officeCopyCount(): number {
  return officeCopyAttempts
}

export async function copyToOffice(payload: OfficeCopyPayload): Promise<'ole' | 'static'> {
  validateCopyPayload(payload)
  officeCopyAttempts += 1
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (BUILD_DIAGNOSTICS && process.env.MOLDESIGN_OLE_FORCE_FAILURE === '1') throw new Error('测试注入：OLE 服务不可用')
      await copyOleObject(payload)
      return 'ole'
    } catch (error) {
      lastError = error
      if (attempt < 2) {
        await new Promise<void>((resolve) => setTimeout(resolve, 150 * (attempt + 1)))
      }
    }
  }
  await appendDiagnosticLine(
    path.join(app.getPath('userData'), 'moldesign-office-diagnostic.log'),
    `${new Date().toISOString()} OLE retries=3 lastError=${lastError instanceof Error ? lastError.message : String(lastError)}\n`,
  )
  // 静态 EMF 回退也可能撞上剪贴板被 Office 短暂占用；重试三次再报错，
  // 否则连续复制时会把可恢复的锁冲突暴露成用户可见失败。
  let staticError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await runOfficeProcess(
        officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
        ['copy'],
        payload,
      )
      return 'static'
    } catch (error) {
      staticError = error
      if (attempt < 2) await new Promise<void>((resolve) => setTimeout(resolve, 200 * (attempt + 1)))
    }
  }
  throw staticError instanceof Error ? staticError : new Error(String(staticError))
}

export async function writeTextClipboard(text: string): Promise<void> {
  await runOfficeProcess(officeResourcePath(path.join('office', 'MolDesign.Office.exe')), ['write-text'], { Text: text })
}

export async function readKetClipboard(): Promise<string> {
  const output = await runOfficeProcess(
    officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
    ['read-ket'],
  )
  return (JSON.parse(output) as { ket: string }).ket
}

export async function inspectClipboard(): Promise<string[]> {
  const output = await runOfficeProcess(
    officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
    ['inspect-clipboard'],
  )
  return JSON.parse(output) as string[]
}

export async function inspectEmf(): Promise<Record<string, number>> {
  const output = await runOfficeProcess(
    officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
    ['inspect-emf'],
  )
  return JSON.parse(output) as Record<string, number>
}

export async function insertOffice(payload: OfficeInsertPayload): Promise<void> {
  const expectedExtension = payload.host === 'word' ? '.docx' : '.pptx'
  if (path.extname(payload.documentPath).toLowerCase() !== expectedExtension) {
    throw new Error(`Office 目标文件必须使用 ${expectedExtension} 扩展名`)
  }
  if (path.extname(payload.moleculePath).toLowerCase() !== '.mold') {
    throw new Error('Office 嵌入仅支持已保存的 .mold 文档')
  }
  const command = payload.host === 'word' ? 'insert-word' : 'insert-powerpoint'
  await runOfficeProcess(
    officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
    [command],
    {
      DocumentPath: payload.documentPath,
      MoleculePath: payload.moleculePath,
      IconPath: officeResourcePath('icon.ico'),
    },
  )
}

export async function inspectOffice(
  host: OfficeHost,
  documentPath: string,
): Promise<Record<string, unknown>> {
  const output = await runOfficeProcess(
    officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
    ['inspect-office'],
    {
      DocumentPath: documentPath,
      MoleculePath: '',
      IconPath: '',
      Host: host,
    },
  )
  return JSON.parse(output) as Record<string, unknown>
}
