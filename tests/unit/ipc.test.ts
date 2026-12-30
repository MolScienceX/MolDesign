import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app as electronApp } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerIpcHandlers } from '../../shells/electron/main/ipc'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  recentFiles: [] as string[],
  storeNames: [] as string[],
  addRecentDocument: vi.fn(),
  clearRecentDocuments: vi.fn(),
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
  fromWebContents: vi.fn(),
  copyToOffice: vi.fn(),
  insertOffice: vi.fn(),
  inspectClipboard: vi.fn(),
  inspectEmf: vi.fn(),
  inspectOffice: vi.fn(),
  readKetClipboard: vi.fn(),
  readClipboard: vi.fn(),
  readText: vi.fn(),
  writeText: vi.fn(),
  writeNativeText: vi.fn(),
  clearClipboard: vi.fn(),
  readOleSession: vi.fn(),
  commitOleSession: vi.fn(),
  closeOleSession: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    addRecentDocument: mocks.addRecentDocument,
    clearRecentDocuments: mocks.clearRecentDocuments,
  },
  BrowserWindow: {
    fromWebContents: mocks.fromWebContents,
  },
  dialog: {
    showOpenDialog: mocks.showOpenDialog,
    showSaveDialog: mocks.showSaveDialog,
  },
  clipboard: {
    read: mocks.readClipboard,
    readText: mocks.readText,
    writeText: mocks.writeText,
    clear: mocks.clearClipboard,
  },
  ipcMain: {
    handle: (channel: string, handler: IpcHandler) => {
      mocks.handlers.set(channel, handler)
    },
  },
}))

vi.mock('../../shells/electron/main/officeService', () => ({
  copyToOffice: mocks.copyToOffice,
  insertOffice: mocks.insertOffice,
  inspectClipboard: mocks.inspectClipboard,
  inspectEmf: mocks.inspectEmf,
  inspectOffice: mocks.inspectOffice,
  readKetClipboard: mocks.readKetClipboard,
  writeTextClipboard: mocks.writeNativeText,
}))

vi.mock('../../shells/electron/main/ole/oleIpcClient', () => ({
  readOleSession: mocks.readOleSession,
  commitOleSession: mocks.commitOleSession,
  closeOleSession: mocks.closeOleSession,
}))

vi.mock('electron-store', () => ({
  default: class Store {
    constructor(options: { name: string }) {
      mocks.storeNames.push(options.name)
    }

    get(_key: string): string[] {
      return [...mocks.recentFiles]
    }

    set(_key: string, value: string[]): void {
      mocks.recentFiles = [...value]
    }
  },
}))

const testResultsDirectory = path.resolve('test-results')
let temporaryDirectory: string

function getHandler(channel: string): IpcHandler {
  const handler = mocks.handlers.get(channel)
  if (!handler) {
    throw new Error(`未注册 ${channel}`)
  }
  return (event, ...args) => {
    const details = event as { sender?: object }
    return handler(
      {
        ...details,
        sender: {
          getURL: () => 'app://moldesign/index.html',
          ...details.sender,
        },
      },
      ...args,
    )
  }
}

async function selectSavePath(filePath: string): Promise<void> {
  mocks.showSaveDialog.mockResolvedValue({
    canceled: false,
    filePath,
    filterIndex: 1,
  })
  await getHandler('dialog:save')({}, filePath, [{ name: 'Document', extensions: [path.extname(filePath).slice(1)] }])
}

beforeEach(async () => {
  Object.assign(electronApp, { isPackaged: false })
  delete process.env.MOLDESIGN_ENABLE_DIAGNOSTICS
  delete process.env.MOLDESIGN_DIAGNOSTICS
  mocks.handlers.clear()
  mocks.recentFiles = []
  mocks.storeNames.length = 0
  vi.clearAllMocks()
  mocks.fromWebContents.mockReturnValue(null)
  await mkdir(testResultsDirectory, { recursive: true })
  temporaryDirectory = await mkdtemp(path.join(testResultsDirectory, 'ipc-'))
})

afterEach(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true })
})

describe('recent files IPC', () => {
  it('读取持久化列表并使用独立存储名称', async () => {
    mocks.recentFiles = ['first.mol', 'second.ket']

    await expect(registerIpcHandlers()).resolves.toEqual(['first.mol', 'second.ket'])
    expect(mocks.storeNames).toEqual(['moldesign-recent-files', 'moldesign-preferences', 'moldesign-templates', 'moldesign-template-plugins'])
    expect(await getHandler('recent:list')({})).toEqual(['first.mol', 'second.ket'])
  })

  it('成功打开和写入后去重置顶且最多保留十条', async () => {
    const onRecentFilesChanged = vi.fn()
    await registerIpcHandlers(onRecentFilesChanged)
    const filePaths = Array.from({ length: 11 }, (_, index) =>
      path.join(temporaryDirectory, `document-${index}.mol`),
    )
    await writeFile(filePaths[0], '打开内容', 'utf8')
    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePaths[0]] })

    expect(
      await getHandler('dialog:open')({ sender: {} }, [{ name: '分子', extensions: ['mol'] }]),
    ).toEqual({ path: filePaths[0], content: '打开内容' })
    for (const filePath of filePaths) {
      await selectSavePath(filePath)
      await getHandler('fs:write')({}, filePath, '内容')
    }
    await getHandler('fs:write')({}, filePaths[5], '更新')

    const recentFiles = (await getHandler('recent:list')({})) as string[]
    expect(recentFiles).toHaveLength(10)
    expect(recentFiles[0]).toBe(filePaths[5])
    expect(recentFiles.filter((filePath) => filePath === filePaths[5])).toHaveLength(1)
    expect(recentFiles).not.toContain(filePaths[0])
    expect(mocks.recentFiles).toEqual(recentFiles)
    expect(mocks.addRecentDocument).toHaveBeenCalledTimes(13)
    expect(onRecentFilesChanged).toHaveBeenLastCalledWith(recentFiles)
  })

  it('授权历史最近文件，读取成功后加入最近文件并在清空时同步系统列表', async () => {
    const onRecentFilesChanged = vi.fn()
    const filePath = path.join(temporaryDirectory, 'read me.smi')
    await writeFile(filePath, 'C=C', 'utf8')
    mocks.recentFiles = [filePath]
    await registerIpcHandlers(onRecentFilesChanged)

    await expect(getHandler('fs:read')({}, filePath)).resolves.toBe('C=C')
    expect(mocks.addRecentDocument).toHaveBeenCalledWith(filePath)

    await getHandler('recent:clear')({})
    expect(await getHandler('recent:list')({})).toEqual([])
    expect(mocks.recentFiles).toEqual([])
    expect(mocks.clearRecentDocuments).toHaveBeenCalledOnce()
    expect(onRecentFilesChanged).toHaveBeenLastCalledWith([])
  })
})

describe('IPC validation and routing', () => {
  it('把静态 Office 回退结果返回给渲染进程', async () => {
    mocks.copyToOffice.mockResolvedValue('static')
    await registerIpcHandlers()

    await expect(getHandler('office:copy')({}, { Ket: 'ket', Svg: 'svg' })).resolves.toBe('static')
  })

  it('保存并读取用户样式预设', async () => {
    await registerIpcHandlers()
    const presets = [{ id: 'user-1', name: '测试样式', style: { bondLength: 1.8 } }]

    await getHandler('preferences:set-presets')({}, presets)
    await expect(getHandler('preferences:get-presets')({})).resolves.toEqual(presets)
  })

  it('路由私有 KET 和普通文本读取', async () => {
    mocks.readKetClipboard.mockResolvedValue('{"root":{"nodes":[]}}')
    mocks.readText.mockResolvedValue('普通文本')
    await registerIpcHandlers()

    await expect(getHandler('clipboard:read-ket')({})).resolves.toBe('{"root":{"nodes":[]}}')
    await expect(getHandler('clipboard:read-text')({})).resolves.toBe('普通文本')
  })

  it('剪贴板异步指纹读取原生 KET 和纯文本，对格式序列稳定', async () => {
    await registerIpcHandlers()
    const fingerprint = getHandler('clipboard:fingerprint')
    await expect(fingerprint({ sender: { getURL: () => 'https://untrusted.example/' } })).rejects.toThrow('拒绝来自非应用页面')
    expect(mocks.readClipboard).not.toHaveBeenCalled()
    const ketType = 'electron application/osclipboard;format="KET"'
    const formats = [ketType, 'text/plain', 'image/png']
    const getType = vi.fn(async (type: string) => new Blob([type === ketType ? '{"root":{}}\0' : 'CCO']))
    mocks.readClipboard.mockResolvedValueOnce([{ types: formats, getType }])
    const original = await fingerprint({})
    expect(original).toMatch(/^[a-f0-9]{64}$/)
    expect(getType.mock.calls).toEqual([['text/plain'], [ketType]])

    mocks.readClipboard.mockResolvedValueOnce([{ types: [...formats].reverse(), getType }])
    await expect(fingerprint({})).resolves.toBe(original)

    getType.mockImplementation(async (type) => new Blob([type === ketType ? '{"root":{"nodes":[]}}\0' : 'CCO']))
    mocks.readClipboard.mockResolvedValueOnce([{ types: formats, getType }])
    await expect(fingerprint({})).resolves.not.toBe(original)

    getType.mockImplementation(async (type) => new Blob([type === ketType ? '{"root":{}}\0' : 'c1ccccc1']))
    mocks.readClipboard.mockResolvedValueOnce([{ types: formats, getType }])
    await expect(fingerprint({})).resolves.not.toBe(original)
  })

  it('指纹拒绝超限剪贴板内容，KET 末尾分隔符不计入限制', async () => {
    await registerIpcHandlers()
    const fingerprint = getHandler('clipboard:fingerprint')
    const ketType = 'electron application/osclipboard;format="KET"'
    const bytes = new Uint8Array(16 * 1024 * 1024 + 1)
    bytes.fill(0x41)
    mocks.readClipboard.mockResolvedValueOnce([{ types: ['text/plain'], getType: async () => new Blob([bytes]) }])
    await expect(fingerprint({})).rejects.toThrow('剪贴板文本超过 16 MiB 限制')
    mocks.readClipboard.mockResolvedValueOnce([{ types: [ketType], getType: async () => new Blob([bytes]) }])
    await expect(fingerprint({})).rejects.toThrow('剪贴板 KET 内容超过 16 MiB 大小限制')

    bytes[bytes.length - 1] = 0
    mocks.readClipboard.mockResolvedValueOnce([{ types: [ketType], getType: async () => new Blob([bytes]) }])
    await expect(fingerprint({})).resolves.toMatch(/^[a-f0-9]{64}$/)
  })

  it('Office 指纹只绑定同一份快照中唯一且匹配的 KET', async () => {
    await registerIpcHandlers()
    const fingerprint = getHandler('clipboard:fingerprint')
    const ketType = 'electron application/osclipboard;format="KET"'
    const expectedKet = '{"root":{"nodes":[]}}'
    const ketEntry = (ket: string) => ({ types: [ketType], getType: async () => new Blob([ket, '\0']) })
    const expectedEntry = ketEntry(expectedKet)
    const otherEntry = ketEntry('{"root":{"nodes":[{"$ref":"mol0"}]}}')

    await expect(fingerprint({}, {})).rejects.toThrow()
    expect(mocks.readClipboard).not.toHaveBeenCalled()
    mocks.readClipboard.mockResolvedValueOnce([expectedEntry])
    await expect(fingerprint({}, expectedKet)).resolves.toMatch(/^[a-f0-9]{64}$/)
    expect(mocks.readClipboard).toHaveBeenCalledOnce()

    const replacementText = { types: ['text/plain'], getType: async () => new Blob(['c1ccccc1']) }
    mocks.readClipboard.mockResolvedValueOnce([replacementText])
    await expect(fingerprint({}, expectedKet)).resolves.toBeNull()
    mocks.readClipboard.mockResolvedValueOnce([otherEntry])
    await expect(fingerprint({}, expectedKet)).resolves.toBeNull()
    mocks.readClipboard.mockResolvedValueOnce([expectedEntry, otherEntry])
    await expect(fingerprint({}, expectedKet)).resolves.toBeNull()
  })

  it.each(['win32', 'darwin', 'linux'])('%s 纯文本写入经过类型检查并调用对应的系统剪贴板', async (platform) => {
    await registerIpcHandlers()
    const handler = getHandler('clipboard:write-text')
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: platform })
    try {
      await expect(handler({}, { text: 'CCO' })).rejects.toThrow('剪贴板文本必须是字符串')
      expect(mocks.writeNativeText).not.toHaveBeenCalled()
      expect(mocks.writeText).not.toHaveBeenCalled()
      expect(mocks.clearClipboard).not.toHaveBeenCalled()

      await handler({}, 'CCO')
      if (platform === 'win32') {
        expect(mocks.writeNativeText).toHaveBeenCalledExactlyOnceWith('CCO')
        expect(mocks.writeText).not.toHaveBeenCalled()
        expect(mocks.clearClipboard).not.toHaveBeenCalled()
      } else {
        expect(mocks.writeNativeText).not.toHaveBeenCalled()
        expect(mocks.clearClipboard).toHaveBeenCalledOnce()
        expect(mocks.writeText).toHaveBeenCalledExactlyOnceWith('CCO')
        expect(mocks.clearClipboard).toHaveBeenCalledBefore(mocks.writeText)
      }
    } finally {
      Object.defineProperty(process, 'platform', original)
    }
  })

  it('生产构建（BUILD_DIAGNOSTICS=false）不注册诊断 IPC，旧环境变量不再生效', async () => {
    // 旧实现用 `!app.isPackaged || env` 控制；S04 改为构建期常量，单测按生产构建语义运行。
    Object.assign(electronApp, { isPackaged: false })
    await registerIpcHandlers()
    expect(mocks.handlers.has('office:inspect-clipboard')).toBe(false)
    expect(mocks.handlers.has('office:inspect-emf')).toBe(false)
    expect(mocks.handlers.has('office:inspect')).toBe(false)
    expect(mocks.handlers.has('diagnostics:write')).toBe(false)

    process.env.MOLDESIGN_ENABLE_DIAGNOSTICS = '1'
    process.env.MOLDESIGN_DIAGNOSTICS = '1'
    Object.assign(electronApp, { isPackaged: true })
    await registerIpcHandlers()
    expect(mocks.handlers.has('office:inspect-clipboard')).toBe(false)
    expect(mocks.handlers.has('office:inspect-emf')).toBe(false)
    expect(mocks.handlers.has('office:inspect')).toBe(false)
    expect(mocks.handlers.has('diagnostics:write')).toBe(false)
  })

  it('以 base64 返回 MOLD 打开结果，并授权专用二进制读取', async () => {
    const filePath = path.join(temporaryDirectory, 'binary.mold')
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 255])
    await writeFile(filePath, bytes)
    mocks.recentFiles = [filePath]
    await registerIpcHandlers()

    await expect(getHandler('fs:read-binary')({}, filePath)).resolves.toBe(bytes.toString('base64'))
    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })
    await expect(getHandler('dialog:open')({}, [])).resolves.toEqual({
      path: filePath,
      content: bytes.toString('base64'),
      encoding: 'base64',
    })
  })

  it.each([
    ['fs:read', []],
    ['fs:read-binary', []],
    ['fs:write', ['内容']],
    ['fs:write-binary', ['Q0NP']],
  ])('拒绝未授权路径的 %s 调用', async (channel, args) => {
    await registerIpcHandlers()
    const target = path.join(temporaryDirectory, 'unauthorized.mol')

    await expect(getHandler(channel)({}, target, ...args)).rejects.toThrow('未授权的文件路径')
    expect(mocks.addRecentDocument).not.toHaveBeenCalled()
  })

  it('另存对话框授权返回路径，随后允许写入', async () => {
    await registerIpcHandlers()
    const target = path.join(temporaryDirectory, 'authorized.mol')
    await selectSavePath(target)

    await expect(getHandler('fs:write')({}, target, '内容')).resolves.toBeUndefined()
  })

  it('拒绝无效 base64，且不写入最近文件', async () => {
    await registerIpcHandlers()
    const target = path.join(temporaryDirectory, 'invalid.cdx')
    await selectSavePath(target)

    await expect(getHandler('fs:write-binary')({}, target, 'not base64!')).rejects.toThrow('有效的 base64')
    expect(mocks.addRecentDocument).not.toHaveBeenCalled()
  })

  it('只将窗口自己的就绪事件报告给启动队列', async () => {
    const onRendererReady = vi.fn()
    mocks.fromWebContents.mockReturnValue({ id: 42 })
    await registerIpcHandlers(undefined, onRendererReady)

    await getHandler('app:renderer-ready')({ sender: {} })
    expect(onRendererReady).toHaveBeenCalledWith(42)
  })

  it('拒绝非应用页面的调用', async () => {
    await registerIpcHandlers()

    await expect(getHandler('recent:list')({
      sender: { getURL: () => 'https://untrusted.example/' },
    })).rejects.toThrow('拒绝来自非应用页面')
  })

  describe('最近文件授权语义（S02-02）', () => {
    it('最近文件可读但不可写', async () => {
      const recent = path.join(temporaryDirectory, 'recent.mold')
      await writeFile(recent, 'recent-content')
      mocks.recentFiles = [recent]
      await registerIpcHandlers()

      await expect(getHandler('fs:read')({}, recent)).resolves.toBe(Buffer.from('recent-content').toString('base64'))
      await expect(getHandler('fs:write')({}, recent, 'x')).rejects.toThrow('未授权的文件路径')
    })

    it('清除最近文件后读取被拒绝', async () => {
      const recent = path.join(temporaryDirectory, 'cleared.mold')
      await writeFile(recent, 'content')
      mocks.recentFiles = [recent]
      await registerIpcHandlers()

      await getHandler('recent:clear')({})
      await expect(getHandler('fs:read')({}, recent)).rejects.toThrow('未授权的文件路径')
    })
  })

  describe('Office 双路径授权（S02-03）', () => {    it('两个路径都未授权时拒绝，且不启动 helper', async () => {
      await registerIpcHandlers()
      const documentPath = path.join(temporaryDirectory, 'unauthorized.docx')
      const moleculePath = path.join(temporaryDirectory, 'unauthorized.mold')

      await expect(getHandler('office:insert')({}, { host: 'word', documentPath, moleculePath }))
        .rejects.toThrow('未授权的 Office 目标文档路径')
      expect(mocks.insertOffice).not.toHaveBeenCalled()
    })

    it('只授权文档路径时拒绝分子路径，仍不启动 helper', async () => {
      await registerIpcHandlers()
      const documentPath = path.join(temporaryDirectory, 'target.docx')
      const moleculePath = path.join(temporaryDirectory, 'molecule.mold')
      await selectSavePath(documentPath)

      await expect(getHandler('office:insert')({}, { host: 'word', documentPath, moleculePath }))
        .rejects.toThrow('未授权的分子文档路径')
      expect(mocks.insertOffice).not.toHaveBeenCalled()
    })

    it('双路径都授权后才进入受控 helper 边界', async () => {
      await registerIpcHandlers()
      const documentPath = path.join(temporaryDirectory, 'authorized.docx')
      const moleculePath = path.join(temporaryDirectory, 'authorized.mold')
      await selectSavePath(documentPath)
      await selectSavePath(moleculePath)

      await getHandler('office:insert')({}, { host: 'word', documentPath, moleculePath })
      expect(mocks.insertOffice).toHaveBeenCalledWith(expect.objectContaining({
        host: 'word',
        documentPath,
        moleculePath,
      }))
    })

    it('错误扩展名即使已授权也拒绝', async () => {
      await registerIpcHandlers()
      const documentPath = path.join(temporaryDirectory, 'wrong.pptx')
      const moleculePath = path.join(temporaryDirectory, 'wrong.docx')
      await selectSavePath(documentPath)
      await selectSavePath(moleculePath)

      await expect(getHandler('office:insert')({}, { host: 'word', documentPath, moleculePath }))
        .rejects.toThrow('未授权的 Office 目标文档路径')
      expect(mocks.insertOffice).not.toHaveBeenCalled()
    })
  })
})
