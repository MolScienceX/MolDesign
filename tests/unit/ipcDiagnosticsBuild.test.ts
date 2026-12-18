import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * S04-02：诊断测试构建（BUILD_DIAGNOSTICS=true）仍注册诊断 IPC。
 * 生产构建的“不注册”由 ipc.test.ts 覆盖；两个文件各自拥有独立模块图。
 */
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    addRecentDocument: vi.fn(),
    clearRecentDocuments: vi.fn(),
    getPath: () => '/tmp',
  },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  clipboard: { readText: vi.fn(), writeText: vi.fn(), clear: vi.fn() },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      mocks.handlers.set(channel, handler)
    },
  },
}))

vi.mock('electron-store', () => ({
  default: class Store {
    get(): string[] {
      return []
    }

    set(): void {}
  },
}))

vi.mock('../../shells/electron/main/officeService', () => ({
  copyToOffice: vi.fn(),
  insertOffice: vi.fn(),
  inspectClipboard: vi.fn(),
  inspectEmf: vi.fn(),
  inspectOffice: vi.fn(),
  readKetClipboard: vi.fn(),
  writeTextClipboard: vi.fn(),
}))

vi.mock('../../shells/electron/main/ole/oleIpcClient', () => ({
  readOleSession: vi.fn(),
  commitOleSession: vi.fn(),
  closeOleSession: vi.fn(),
}))

vi.mock('../../shells/electron/shared/buildFlags', () => ({ BUILD_DIAGNOSTICS: true }))

import { registerIpcHandlers } from '../../shells/electron/main/ipc'

describe('诊断测试构建保留诊断 IPC（S04-02）', () => {
  beforeEach(() => {
    mocks.handlers.clear()
  })

  afterEach(() => {
    delete process.env.MOLDESIGN_ENABLE_DIAGNOSTICS
    delete process.env.MOLDESIGN_DIAGNOSTICS
  })

  it('诊断构建注册 office inspect 与 diagnostics:write', async () => {
    await registerIpcHandlers()
    expect(mocks.handlers.has('office:inspect-clipboard')).toBe(true)
    expect(mocks.handlers.has('office:inspect-emf')).toBe(true)
    expect(mocks.handlers.has('office:inspect')).toBe(true)
    expect(mocks.handlers.has('diagnostics:office-copy-count')).toBe(true)
    expect(mocks.handlers.has('diagnostics:write')).toBe(true)
  })
})
