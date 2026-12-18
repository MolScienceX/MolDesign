import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultUpdatePreferences, type UpdateStatus } from '../../shared/softwareUpdates'
import { registerIpcHandlers } from '../../shells/electron/main/ipc'
import { registerUpdateHandlers } from '../../shells/electron/main/ipc/updates'
import { type InstallSite, noUpdateStorage, type ReadyInstaller, type UpdateBackend } from '../../shells/electron/main/updates/updateController'
import { createMainWindow } from '../../shells/electron/main/window'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
type Listener = (...args: never[]) => void
type FakeWindow = ReturnType<typeof createMainWindow>
type FakeRequest = { options: Record<string, unknown>; reply(status: number): void }

const VERSION = '1.10.3'
const INSTALLER = 'C:\\Users\\someone\\AppData\\Roaming\\MolDesign\\update-cache\\session-0123456789abcdef01234567\\MolDesign-1.10.3-x64.exe'
const SOURCE = 'https://updates.example.invalid/releases/'

/** 只在内存里生成的临时公钥，用来看主进程是否认内置的源；不写入任何文件。 */
const PUBLIC_KEY = generateKeyPairSync('ed25519').publicKey
  .export({ type: 'spki', format: 'der' })
  .subarray(-32)
  .toString('base64')

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  live: new Map<number, { destroy(): void }>(),
  sent: [] as Array<{ windowId: number; args: unknown[] }>,
  prompts: [] as Array<(value: { response: number }) => void>,
  storeNames: [] as string[],
  requests: [] as FakeRequest[],
  source: { baseUrl: '', publicKey: '' },
  app: {
    isPackaged: false,
    getVersion: vi.fn<() => string>(() => '1.10.2'),
    getPath: vi.fn<(name: string) => string>(() => 'C:\\Users\\someone\\AppData\\Roaming\\MolDesign'),
    on: vi.fn(),
    removeListener: vi.fn(),
    quit: vi.fn(),
  },
}))

/** Electron 的替身：窗口、对话框、IPC 和网络都由测试掌握。 */
vi.mock('electron', () => {
  class Emitter {
    private listeners = new Map<string, Listener[]>()
    on(event: string, listener: Listener) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
      return this
    }
    once(event: string, listener: Listener) {
      const once = (...args: never[]) => {
        this.listeners.set(event, (this.listeners.get(event) ?? []).filter((item) => item !== once))
        listener(...args)
      }
      return this.on(event, once)
    }
    emit(event: string, ...args: unknown[]) {
      for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...(args as never[]))
    }
  }

  class WebContents extends Emitter {
    mainFrame = {}
    constructor(readonly id: number) { super() }
    isDestroyed() { return false }
    send(...args: unknown[]) { mocks.sent.push({ windowId: this.id, args }) }
    setWindowOpenHandler() { /* 不开新窗口 */ }
    getURL() { return 'app://moldesign/' }
    reload() { /* 渲染端重载 */ }
  }

  class BrowserWindow extends Emitter {
    static nextId = 1
    static fromId(id: number) { return mocks.live.get(id) ?? null }
    static fromWebContents(sender: { id: number }) {
      return [...mocks.live.values()].find((item) => (item as BrowserWindow).webContents.id === sender.id) ?? null
    }
    static getAllWindows() { return [...mocks.live.values()] }
    id = BrowserWindow.nextId++
    webContents = new WebContents(this.id)
    destroyed = false
    maximized = false
    constructor(_options?: unknown) { super() }
    isDestroyed() { return this.destroyed }
    loadURL() { return Promise.resolve() }
    isMaximized() { return this.maximized }
    maximize() { this.maximized = true }
    unmaximize() { this.maximized = false }
    isMinimized() { return false }
    minimize() { /* 最小化 */ }
    focus() { /* 聚焦 */ }
    /** close 先发 close 事件，没被拦下才真正关掉并发 closed。 */
    close() {
      const event = { prevented: false, preventDefault() { this.prevented = true } }
      this.emit('close', event)
      if (!event.prevented) this.destroy()
    }
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      mocks.live.delete(this.id)
      this.emit('closed')
    }
  }

  class FakeResponse extends Emitter {
    statusCode = 200
    headers: Record<string, string | string[]> = {}
  }

  /** net.request 的替身：请求一发出就交给测试，回答由测试给。 */
  class FakeRequest extends Emitter {
    response = new FakeResponse()
    headers: Record<string, string> = {}
    constructor(readonly options: Record<string, unknown>) { super() }
    setHeader(name: string, value: string) { this.headers[name] = value }
    end() { this.emit('finish'); this.emit('close') }
    abort() { queueMicrotask(() => this.emit('abort')) }
    reply(status: number, text = 'not found') {
      this.response.statusCode = status
      this.emit('response', this.response)
      this.response.emit('data', Buffer.from(text))
      this.response.emit('end')
    }
  }

  return {
    BrowserWindow,
    app: mocks.app,
    dialog: { showMessageBox: vi.fn(() => new Promise((resolve) => { mocks.prompts.push(resolve) })) },
    ipcMain: { handle: (channel: string, handler: IpcHandler) => { mocks.handlers.set(channel, handler) } },
    net: { request: (options: Record<string, unknown>) => { const request = new FakeRequest(options); mocks.requests.push(request); return request } },
  }
})

vi.mock('electron-store', () => ({
  default: class Store {
    constructor(options: { name: string }) { mocks.storeNames.push(options.name) }
    get(): undefined { return undefined }
    set(): void { /* 不落盘 */ }
    delete(): void { /* 不落盘 */ }
  },
}))

vi.mock('../../shells/electron/main/updates/updateSource', () => ({ builtinUpdateSource: mocks.source }))
vi.mock('../../shells/electron/main/ipc/files', () => ({ registerFileHandlers: async () => ['first.mol', 'second.ket'], authorizePath: () => undefined }))
vi.mock('../../shells/electron/main/ipc/preferences', () => ({ registerPreferenceHandlers: async () => undefined }))
vi.mock('../../shells/electron/main/ipc/templatePlugins', () => ({ registerTemplatePluginHandlers: async () => undefined }))
vi.mock('../../shells/electron/main/ipc/office', () => ({ registerOfficeHandlers: () => undefined }))

function getHandler(channel: string): IpcHandler {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(`未注册 ${channel}`)
  return handler
}

function open(): FakeWindow {
  const window = createMainWindow()
  mocks.live.set(window.id, window)
  return window
}

/** 渲染端的请求，形状同 Electron 的 IpcMainInvokeEvent：主框架在 sender 上。 */
function eventOf(window: FakeWindow, frame: 'main' | 'sub' = 'main') {
  const mainFrame = window.webContents.mainFrame
  return {
    sender: { id: window.webContents.id, getURL: () => 'app://moldesign/index.html', mainFrame },
    senderFrame: frame === 'sub' ? {} : mainFrame,
  }
}

/** 主进程不认识的发送者。 */
const stranger = {
  sender: { id: 424242, getURL: () => 'app://moldesign/index.html', mainFrame: {} },
  senderFrame: {},
}

function withPlatform(value: string): () => void {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value })
  return () => { Object.defineProperty(process, 'platform', original) }
}

/** 让已经排好的微任务跑完。 */
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve() }

/** 安装前的现场替身：一切妥当，`calls` 记下主进程按什么顺序问过它。 */
function fakeSite() {
  const state = { holding: false, calls: [] as string[] }
  const site: InstallSite = {
    begin: () => { state.calls.push('begin') },
    end: () => { state.calls.push('end') },
    exitReason: () => 'install',
    settleDocuments: async () => { state.calls.push('settle'); return 'clean' },
    changed: () => undefined,
    oleActive: () => false,
    readonlyResultWindows: () => 0,
    confirmClosingResultWindows: async () => true,
    restart: async () => { state.calls.push('restart') },
    cancel: () => { state.calls.push('cancel') },
    holdWindow: (id) => { state.calls.push(`hold:${id}`); return state.holding },
    reportDocuments: (id) => { state.calls.push(`documents:${id}`) },
  }
  return { site, state }
}

function fakeBackend() {
  return {
    check: vi.fn(async () => ({ version: VERSION })),
    download: vi.fn<UpdateBackend['download']>(async () => undefined),
    verify: vi.fn<UpdateBackend['verify']>(async () => undefined),
    withReadyInstaller: vi.fn(async (version: string, use: (installer: ReadyInstaller) => Promise<unknown>) => use({ version, path: INSTALLER })),
    launch: vi.fn<UpdateBackend['launch']>(async () => undefined),
  }
}

/** 用替身后端和替身现场登记更新的 IPC。 */
function setup() {
  const backend = fakeBackend()
  const { site, state } = fakeSite()
  const published: UpdateStatus[] = []
  const hooks = registerUpdateHandlers(() => ({
    // Mock 的类型展开会丢掉泛型签名，交给控制器之前断言一次
    currentVersion: '1.10.2', backend: backend as unknown as UpdateBackend, site, prepared: Promise.resolve(),
    storage: noUpdateStorage, publish: (status) => published.push(status),
  }))
  return { backend, site, state, published, hooks }
}

const unavailable = { phase: 'unavailable', currentVersion: '', preferences: defaultUpdatePreferences }
const CHANNELS: Array<[string, unknown[]]> = [
  ['updates:status', []],
  ['updates:check', []],
  ['updates:download', []],
  ['updates:install', [VERSION]],
  ['updates:cancel', []],
  ['updates:preferences', [{ autoCheck: false, backgroundDownload: false }]],
  ['updates:documents', ['not-saved']],
]

let directory: string
let restorePlatform: () => void

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.sent.length = 0
  mocks.prompts.length = 0
  mocks.storeNames.length = 0
  mocks.requests.length = 0
  mocks.source.baseUrl = SOURCE
  mocks.source.publicKey = PUBLIC_KEY
  mocks.app.isPackaged = true
  // 真实环境只在打包后的 Windows 版本里启用；单测按这个前提来，不依赖跑测试的机器
  restorePlatform = withPlatform('win32')
  directory = await mkdtemp(path.join(os.tmpdir(), 'moldesign-update-ipc-'))
  mocks.app.getPath.mockImplementation(() => directory)
})

afterEach(async () => {
  for (const window of [...mocks.live.values()]) window.destroy()
  restorePlatform()
  await rm(directory, { recursive: true, force: true })
})

describe('update IPC: who may ask, and what they may pass', () => {
  it('answers a document window and drives the update with what it asks for', async () => {
    const { backend, state } = setup()
    const window = open()
    expect(await getHandler('updates:status')(eventOf(window))).toMatchObject({ phase: 'idle', currentVersion: '1.10.2' })
    expect(await getHandler('updates:check')(eventOf(window))).toMatchObject({ phase: 'ready', version: VERSION })
    expect(await getHandler('updates:download')(eventOf(window))).toMatchObject({ phase: 'ready' })
    expect(await getHandler('updates:preferences')(eventOf(window), { autoCheck: false, backgroundDownload: false })).toMatchObject({
      preferences: { autoCheck: false, backgroundDownload: false },
    })
    expect(await getHandler('updates:install')(eventOf(window), VERSION)).toMatchObject({ phase: 'installing', failure: undefined })
    expect(backend.launch).toHaveBeenCalledExactlyOnceWith({ version: VERSION, path: INSTALLER })
    expect(state.calls).toEqual(['begin', 'settle', 'restart', 'end'])
    expect(await getHandler('updates:cancel')(eventOf(window))).toMatchObject({ phase: 'installing' })
  })

  it('gives a sub-frame or an unknown sender the neutral status and does nothing for it', async () => {
    const { backend, state } = setup()
    const window = open()
    const hostile: Array<[string, unknown[]]> = [
      ['updates:install', ['C:\\Users\\someone\\evil.exe']],
      ['updates:preferences', ['install everything']],
      ['updates:documents', ['saved']],
    ]
    for (const event of [eventOf(window, 'sub'), stranger]) {
      for (const [channel, args] of [...CHANNELS, ...hostile]) {
        const answer = await getHandler(channel)(event, ...args)
        if (channel === 'updates:documents') expect(answer).toBeUndefined()
        else expect(answer).toEqual(unavailable)
      }
    }
    expect(backend.check).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
    expect(state.calls).toEqual([])
  })

  it('refuses a page that is not the app', async () => {
    setup()
    const window = open()
    const foreign = { ...eventOf(window), sender: { ...eventOf(window).sender, getURL: () => 'https://untrusted.example/' } }
    for (const [channel, args] of CHANNELS) {
      await expect(getHandler(channel)(foreign, ...args)).rejects.toThrow('拒绝来自非应用页面')
    }
  })

  it('takes only a string as the version to confirm, and never uses it as a target', async () => {
    const { backend, state } = setup()
    const window = open()
    await getHandler('updates:check')(eventOf(window))
    for (const bad of [undefined, null, 1, {}, [VERSION], { version: VERSION, path: 'C:\\evil.exe' }]) {
      await expect(getHandler('updates:install')(eventOf(window), bad)).rejects.toThrow('要确认的版本必须是字符串')
    }
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    // 对不上就绪的版本：什么都不启动
    for (const wrong of ['C:\\Users\\someone\\evil.exe', `https://evil.example/${VERSION}`, `${VERSION}.exe`, '']) {
      expect(await getHandler('updates:install')(eventOf(window), wrong)).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'version-mismatch' })
    }
    expect(backend.launch).not.toHaveBeenCalled()
    expect(state.calls).toEqual([])
  })

  it('does nothing when nothing is ready, so a request can never start an installer by itself', async () => {
    const { backend } = setup()
    const window = open()
    expect(await getHandler('updates:install')(eventOf(window), VERSION)).toMatchObject({ phase: 'idle' })
    expect(await getHandler('updates:cancel')(eventOf(window))).toMatchObject({ phase: 'idle' })
    expect(await getHandler('updates:download')(eventOf(window))).toMatchObject({ phase: 'idle' })
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it('stores only the two preferences and refuses anything else', async () => {
    setup()
    const window = open()
    const preferences = getHandler('updates:preferences')
    // 旧的退出安装勾选存不进来
    expect(await preferences(eventOf(window), { autoCheck: false, backgroundDownload: true, installOnQuit: true })).toMatchObject({
      preferences: { autoCheck: false, backgroundDownload: true },
    })
    for (const bad of [undefined, null, 'yes', { autoCheck: 'yes', backgroundDownload: true }, { autoCheck: true }, { backgroundDownload: true }]) {
      await expect(preferences(eventOf(window), bad)).rejects.toThrow(TypeError)
    }
    expect(await getHandler('updates:status')(eventOf(window))).toMatchObject({ preferences: { autoCheck: false, backgroundDownload: true } })
  })

  it('takes only the one document outcome, and only for the asking window', async () => {
    const { state } = setup()
    const window = open()
    const documents = getHandler('updates:documents')
    expect(await documents(eventOf(window), 'not-saved')).toBeUndefined()
    for (const bad of [undefined, 'saved', 'discarded', { outcome: 'not-saved' }]) {
      await expect(documents(eventOf(window), bad)).rejects.toThrow('不认识的保存结果')
    }
    expect(await documents(eventOf(window, 'sub'), 'not-saved')).toBeUndefined()
    expect(state.calls).toEqual([`documents:${window.id}`])
  })

  it('keeps updates unavailable when no live environment is handed in', async () => {
    const hooks = registerUpdateHandlers(() => undefined)
    const window = open()
    for (const [channel, args] of CHANNELS) {
      const answer = await getHandler(channel)(eventOf(window), ...args)
      if (channel === 'updates:documents') expect(answer).toBeUndefined()
      else if (channel === 'updates:preferences') {
        // 偏好照常可以改，只是没有更新可做
        expect(answer).toEqual({ ...unavailable, preferences: { autoCheck: false, backgroundDownload: false } })
      } else expect(answer).toEqual(unavailable)
    }
    expect(hooks.holdWindow(window as never)).toBe(false)
    expect(() => hooks.rendererReady(window as never)).not.toThrow()
    expect(mocks.app.getVersion).not.toHaveBeenCalled()
    expect(mocks.requests).toEqual([])
    expect(mocks.sent).toEqual([])
  })
})

describe('the live update environment', () => {
  it.each<[string, () => () => void]>([
    ['a development build', () => { mocks.app.isPackaged = false; return () => undefined }],
    ['another platform', () => withPlatform('darwin')],
    ['a build without a built-in source', () => { mocks.source.baseUrl = ''; return () => undefined }],
    ['a build without a built-in public key', () => { mocks.source.publicKey = ''; return () => undefined }],
  ])('stays unavailable, and sends nothing, for %s', async (_label, arrange) => {
    const restore = arrange()
    try {
      const window = open()
      registerUpdateHandlers()
      for (const channel of ['updates:status', 'updates:check', 'updates:download', 'updates:cancel']) {
        expect(await getHandler(channel)(eventOf(window))).toEqual(unavailable)
      }
      expect(mocks.app.getVersion).not.toHaveBeenCalled()
      expect(mocks.app.getPath).not.toHaveBeenCalled()
      expect(mocks.requests).toEqual([])
      expect(mocks.storeNames).toEqual([])
    } finally {
      restore()
    }
  })

  it('requests only the built-in source, whatever the renderer passes along', async () => {
    const window = open()
    registerUpdateHandlers()
    expect(mocks.storeNames).toEqual(['moldesign-updates'])
    // 渲染端多给的参数一概不理
    const checking = getHandler('updates:check')(eventOf(window), { baseUrl: 'https://evil.example' }, 'https://evil.example/latest.json')
    await vi.waitFor(() => expect(mocks.requests.length).toBeGreaterThan(0))
    const request = mocks.requests[0]
    expect(String(request.options.url).startsWith(SOURCE)).toBe(true)
    expect(request.options).toMatchObject({ method: 'GET', credentials: 'omit', useSessionCookies: false })
    request.reply(404)
    await expect(checking).resolves.toMatchObject({ phase: 'error', failure: 'check', reason: 'http-status' })
    expect(mocks.requests).toHaveLength(1)
    // 状态里没有源的地址
    expect(JSON.stringify(await getHandler('updates:status')(eventOf(window)))).not.toContain('updates.example')
  })

  it('requests nothing when the built-in source cannot be used', async () => {
    mocks.source.publicKey = 'not a key'
    const window = open()
    registerUpdateHandlers()
    expect(await getHandler('updates:check')(eventOf(window))).toMatchObject({ phase: 'error', failure: 'check', reason: 'invalid-config' })
    expect(mocks.requests).toEqual([])
  })

  it('pushes every status to each document window with enum fields only', async () => {
    const first = open()
    const second = open()
    registerUpdateHandlers()
    const checking = getHandler('updates:check')(eventOf(first))
    await vi.waitFor(() => expect(mocks.requests.length).toBeGreaterThan(0))
    mocks.requests[0].reply(404)
    await checking

    const pushes = mocks.sent.filter((item) => item.args[0] === 'updates:status')
    expect(pushes.map((item) => item.windowId).sort()).toEqual([first.id, first.id, second.id, second.id].sort())
    const allowed = ['currentVersion', 'updatedVersion', 'phase', 'version', 'releaseNotes', 'percent', 'failure', 'reason', 'preferences']
    for (const { args } of pushes) {
      const status = args[1] as UpdateStatus
      expect(Object.keys(status).every((key) => allowed.includes(key))).toBe(true)
      expect(status.currentVersion).toBe('1.10.2')
      expect(JSON.stringify(status)).not.toMatch(/https?:|[A-Za-z]:\\/)
    }
    const phases = mocks.sent.filter((item) => item.windowId === first.id && item.args[0] === 'updates:status').map((item) => (item.args[1] as UpdateStatus).phase)
    expect(phases).toEqual(['checking', 'error'])
  })

  it('checks the built-in source automatically on the first ready renderer, and only once', async () => {
    const window = open()
    await registerIpcHandlers(undefined, undefined, registerUpdateHandlers())
    await getHandler('app:renderer-ready')(eventOf(window))
    await vi.waitFor(() => expect(mocks.requests.length).toBeGreaterThan(0))
    mocks.requests[0].reply(404)
    await settle()
    const other = open()
    await getHandler('app:renderer-ready')(eventOf(other))
    await settle()
    expect(mocks.requests).toHaveLength(1)
    expect(mocks.app.getPath).toHaveBeenCalledWith('userData')
  })
})

describe('wiring into the IPC registration', () => {
  it('keeps updates unavailable and sends nothing when the entry point hands in no live environment', async () => {
    await expect(registerIpcHandlers()).resolves.toEqual(['first.mol', 'second.ket'])
    const window = open()
    expect(await getHandler('updates:status')(eventOf(window))).toEqual(unavailable)
    await getHandler('app:renderer-ready')(eventOf(window))
    await settle()
    expect(mocks.app.getVersion).not.toHaveBeenCalled()
    expect(mocks.requests).toEqual([])
  })

  it('reports a ready renderer to the updates once, and only for a document window', async () => {
    const { backend, hooks } = setup()
    const onRendererReady = vi.fn()
    await registerIpcHandlers(undefined, onRendererReady, hooks)
    const window = open()
    await getHandler('app:renderer-ready')(eventOf(window))
    expect(onRendererReady).toHaveBeenCalledWith(window.id)
    await settle()
    expect(backend.check).toHaveBeenCalledOnce()
    expect(backend.download).toHaveBeenCalledOnce()

    // 别的 BrowserWindow 就绪不算，再就绪一次也不重查
    hooks.rendererReady({ id: 424242 } as never)
    hooks.rendererReady(window as never)
    await settle()
    expect(backend.check).toHaveBeenCalledOnce()
  })

  it('asks the install site before closing a window on behalf of the renderer', async () => {
    const { state, hooks } = setup()
    await registerIpcHandlers(undefined, undefined, hooks)
    const window = open()
    state.holding = true
    await getHandler('window:control')(eventOf(window), 'close')
    expect(window.isDestroyed()).toBe(false)
    expect(state.calls).toEqual([`hold:${window.id}`])

    // 别的窗口命令不经过安装现场
    await getHandler('window:control')(eventOf(window), 'maximize')
    await getHandler('window:control')(eventOf(window), 'minimize')
    expect(state.calls).toEqual([`hold:${window.id}`])

    state.holding = false
    await getHandler('window:control')(eventOf(window), 'close')
    expect(window.isDestroyed()).toBe(true)
    expect(state.calls).toEqual([`hold:${window.id}`, `hold:${window.id}`])
  })
})
