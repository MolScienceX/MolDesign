import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../shared/softwareUpdates'
import { registerIpcHandlers } from '../../shells/electron/main/ipc'
import { registerUpdateHandlers } from '../../shells/electron/main/ipc/updates'
import { type InstallSitePorts, UpdateInstallSite } from '../../shells/electron/main/updates/updateInstallSite'
import { noUpdateStorage, type ReadyInstaller, UpdateAttemptError, type UpdateBackend } from '../../shells/electron/main/updates/updateController'
import { createMainWindow, documentWindows, onWindowClosePrompt, onWindowDirty, setWindowDirty } from '../../shells/electron/main/window'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
type Listener = (...args: never[]) => void
/** 真 BrowserWindow 的类型加上替身特有的 sent：每扇窗口发给渲染端的消息。 */
type FakeWindow = ReturnType<typeof createMainWindow> & { sent: unknown[][] }

const VERSION = '1.10.3'
const INSTALLER = 'C:\\Users\\someone\\AppData\\Roaming\\MolDesign\\update-cache\\session-0123456789abcdef01234567\\MolDesign-1.10.3-x64.exe'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  live: new Map<number, { destroy(): void; sent: unknown[][] }>(),
  prompts: [] as Array<(value: { response: number }) => void>,
  asked: 0,
  closedHooks: [] as Array<(windowId: number) => void>,
}))

/** Electron 的替身。关窗提示由测试作答；close 先发 close 事件，没被拦下才真正关掉。 */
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
    constructor(readonly id: number, private readonly sent: unknown[][]) { super() }
    isDestroyed() { return false }
    send(...args: unknown[]) { this.sent.push(args) }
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
    sent: unknown[][] = []
    webContents = new WebContents(this.id, this.sent)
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
    close() {
      const event = { prevented: false, preventDefault() { this.prevented = true } }
      this.emit('close', event)
      if (!event.prevented) this.destroy()
    }
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      mocks.live.delete(this.id)
      for (const hook of mocks.closedHooks) hook(this.id)
      this.emit('closed')
    }
  }

  return {
    BrowserWindow,
    app: { getPath: () => 'C:\\tmp', on: vi.fn(), removeListener: vi.fn(), quit: vi.fn() },
    dialog: {
      showMessageBox: () => {
        mocks.asked += 1
        return new Promise((resolve) => { mocks.prompts.push(resolve) })
      },
    },
    ipcMain: { handle: (channel: string, handler: IpcHandler) => { mocks.handlers.set(channel, handler) } },
  }
})

vi.mock('../../shells/electron/main/ipc/files', () => ({ registerFileHandlers: async () => [], authorizePath: () => undefined }))
vi.mock('../../shells/electron/main/ipc/preferences', () => ({ registerPreferenceHandlers: async () => undefined }))
vi.mock('../../shells/electron/main/ipc/templatePlugins', () => ({ registerTemplatePluginHandlers: async () => undefined }))
vi.mock('../../shells/electron/main/ipc/office', () => ({ registerOfficeHandlers: () => undefined }))

function getHandler(channel: string): IpcHandler {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(`未注册 ${channel}`)
  return handler
}

function open(): FakeWindow {
  const window = createMainWindow() as FakeWindow
  mocks.live.set(window.id, window)
  return window
}

/** 渲染端的请求，形状同 Electron 的 IpcMainInvokeEvent。 */
function eventOf(window: FakeWindow) {
  const mainFrame = window.webContents.mainFrame
  return { sender: { id: window.webContents.id, getURL: () => 'app://moldesign/index.html', mainFrame }, senderFrame: mainFrame }
}

/** 让已经排好的微任务跑完。 */
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve() }

/** 用户在关窗提示里的选择：0 保存全部，1 不保存，2 取消。 */
function answer(response: number): void {
  const resolve = mocks.prompts.shift()
  if (!resolve) throw new Error('没有等待中的关窗提示')
  resolve({ response })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => { resolve = res })
  return { promise, resolve }
}

/**
 * 除了 Electron 和下载后端以外都是真的：窗口的关窗提示、未保存标记、安装现场、控制器和 IPC。
 * 退出、关机、OLE、未登记的窗口和重启由测试掌握。
 */
async function world() {
  const backend = {
    check: vi.fn(async () => ({ version: VERSION })),
    download: vi.fn<UpdateBackend['download']>(async () => undefined),
    verify: vi.fn<UpdateBackend['verify']>(async () => undefined),
    withReadyInstaller: vi.fn(async (version: string, use: (installer: ReadyInstaller) => Promise<unknown>) => use({ version, path: INSTALLER })),
    launch: vi.fn<UpdateBackend['launch']>(async () => undefined),
  }
  const signals = {
    quit: new Set<() => void>(),
    shutdown: new Set<() => void>(),
    closed: new Set<(windowId: number) => void>(),
    extraWindows: 0,
    ole: false,
    restart: vi.fn<() => Promise<void>>(async () => undefined),
  }
  mocks.closedHooks.push((windowId) => { for (const listener of signals.closed) listener(windowId) })
  const ports: InstallSitePorts = {
    documentWindows,
    openWindowCount: () => mocks.live.size + signals.extraWindows,
    oleActive: () => signals.ole,
    onClosePrompt: onWindowClosePrompt,
    onDirty: onWindowDirty,
    onClosed: (listener) => { signals.closed.add(listener); return () => { signals.closed.delete(listener) } },
    onQuit: (listener) => { signals.quit.add(listener); return () => { signals.quit.delete(listener) } },
    onShutdown: (listener) => { signals.shutdown.add(listener); return () => { signals.shutdown.delete(listener) } },
    restart: signals.restart,
  }
  const site = new UpdateInstallSite(ports)
  const published: UpdateStatus[] = []
  const hooks = registerUpdateHandlers(() => ({
    // Mock 的类型展开会丢掉泛型签名，交给控制器之前断言一次
    currentVersion: '1.10.2', backend: backend as unknown as UpdateBackend, site, prepared: Promise.resolve(),
    storage: noUpdateStorage, publish: (status) => published.push(status),
  }))
  await registerIpcHandlers(undefined, undefined, hooks)
  const install = (window: FakeWindow) => getHandler('updates:install')(eventOf(window), VERSION)
  const closeRequest = (window: FakeWindow) => getHandler('window:control')(eventOf(window), 'close')
  return { backend, site, signals, published, install, closeRequest }
}

async function ready(window: FakeWindow): Promise<void> {
  expect(await getHandler('updates:check')(eventOf(window))).toMatchObject({ phase: 'ready', version: VERSION })
  expect(mocks.asked).toBe(0)
}

beforeEach(() => {
  mocks.handlers.clear()
  mocks.prompts.length = 0
  mocks.closedHooks.length = 0
  mocks.asked = 0
})

afterEach(() => {
  for (const window of [...mocks.live.values()]) window.destroy()
})

describe('installing from the IPC with real window prompts', () => {
  it('asks about the unsaved document with the existing close prompt and stops when the user cancels', async () => {
    const { backend, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)

    const installing = install(window)
    await settle()
    expect(mocks.asked).toBe(1)
    expect(window.isDestroyed()).toBe(false)
    answer(2)
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'save-cancelled' })
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
    expect(signals.restart).not.toHaveBeenCalled()
    expect(window.isDestroyed()).toBe(false)
    expect(documentWindows()[0].dirty).toBe(true)

    // 用户处理妥当后可以再确认：还是先问
    const again = install(window)
    await settle()
    expect(mocks.asked).toBe(2)
    answer(2)
    await expect(again).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'save-cancelled' })
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it('asks about every unsaved window one after another and installs once they are all handled', async () => {
    const { backend, signals, install } = await world()
    const first = open()
    const second = open()
    setWindowDirty(first, true)
    setWindowDirty(second, true)
    await ready(first)

    const installing = install(first)
    await settle()
    expect(mocks.asked).toBe(1)
    answer(1)
    await settle()
    expect(first.sent.at(-1)).toEqual(['menu:action', 'discard-drafts-and-close'])
    // 第二扇要等第一扇处理完才问
    expect(mocks.asked).toBe(1)
    setWindowDirty(first, false)
    await settle()
    expect(mocks.asked).toBe(2)
    answer(0)
    await settle()
    expect(second.sent.filter((args) => args[0] === 'menu:action').at(-1)).toEqual(['menu:action', 'save-all-and-close'])
    expect(backend.launch).not.toHaveBeenCalled()
    setWindowDirty(second, false)
    await expect(installing).resolves.toMatchObject({ phase: 'installing', failure: undefined })
    expect(backend.launch).toHaveBeenCalledOnce()
    expect(signals.restart).toHaveBeenCalledOnce()
    // 窗口都留着，直到安装程序启动后才由重启去关
    expect(first.isDestroyed()).toBe(false)
    expect(second.isDestroyed()).toBe(false)
  })

  it('keeps the windows open until the installer has started, and holds a close request meanwhile', async () => {
    const { backend, signals, install, closeRequest } = await world()
    const gate = deferred()
    const windowsAtLaunch: number[] = []
    backend.launch.mockImplementationOnce(async () => { windowsAtLaunch.push(mocks.live.size); await gate.promise })
    const window = open()
    setWindowDirty(window, true)
    await ready(window)

    const installing = install(window)
    await settle()
    answer(0)
    await settle()
    expect(window.sent.at(-1)).toEqual(['menu:action', 'save-all-and-close'])
    expect(backend.launch).not.toHaveBeenCalled()
    // 渲染端保存完了：清掉未保存标记，然后像平时一样自己请求关窗
    setWindowDirty(window, false)
    await settle()
    expect(backend.launch).toHaveBeenCalledOnce()
    expect(windowsAtLaunch).toEqual([1])
    await closeRequest(window)
    expect(window.isDestroyed()).toBe(false)

    gate.resolve()
    await expect(installing).resolves.toMatchObject({ phase: 'installing' })
    expect(signals.restart).toHaveBeenCalledOnce()
    // 尝试结束了，关窗请求恢复正常
    await closeRequest(window)
    expect(window.isDestroyed()).toBe(true)
  })

  it('does not hold a window when another document window is still open', async () => {
    const { install, closeRequest } = await world()
    const front = open()
    const other = open()
    setWindowDirty(front, true)
    await ready(front)

    const installing = install(front)
    await settle()
    expect(mocks.asked).toBe(1)
    await closeRequest(other)
    expect(other.isDestroyed()).toBe(true)
    expect(front.isDestroyed()).toBe(false)
    answer(2)
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'save-cancelled' })
  })

  it('stops when saving fails and the renderer reports it', async () => {
    const { backend, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)

    const installing = install(window)
    await settle()
    answer(0)
    await settle()
    await getHandler('updates:documents')(eventOf(window), 'not-saved')
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'save-failed' })
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
    expect(signals.restart).not.toHaveBeenCalled()
    expect(window.isDestroyed()).toBe(false)
    expect(documentWindows()[0].dirty).toBe(true)
  })

  it('stops when a background document becomes dirty while the prompt is open', async () => {
    const { backend, install } = await world()
    const front = open()
    const back = open()
    setWindowDirty(front, true)
    await ready(front)

    const installing = install(front)
    await settle()
    expect(mocks.asked).toBe(1)
    // 用户正在回答前一个窗口时，后台图稿变脏了
    setWindowDirty(back, true)
    answer(0)
    await settle()
    setWindowDirty(front, false)
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'documents-changed' })
    expect(backend.launch).not.toHaveBeenCalled()
    // 没有接着去问后一个窗口
    expect(mocks.asked).toBe(1)
  })

  it.each([
    ['an OLE object is being edited', 'ole', 'ole-active'],
    ['a window nobody registered is open', 'extraWindows', 'unknown-window'],
  ] as const)('stops without asking when %s', async (_label, signal, reason) => {
    const { backend, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)
    if (signal === 'ole') signals.ole = true
    else signals.extraWindows = 1

    await expect(install(window)).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason })
    expect(mocks.asked).toBe(0)
    expect(backend.launch).not.toHaveBeenCalled()
    expect(window.isDestroyed()).toBe(false)
  })

  it('asks before closing a registered read-only result window, and stops when nobody can ask', async () => {
    const { backend, site, signals, install } = await world()
    const window = open()
    await ready(window)
    signals.extraWindows = 1
    site.registerReadonlyResultWindow(900)

    // 界面层还没登记「会关闭结果窗」的告知：停，不碰文档
    await expect(install(window)).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    expect(backend.launch).not.toHaveBeenCalled()
    expect(mocks.asked).toBe(0)

    let confirmed = false
    site.setResultWindowConfirmation(async () => confirmed)
    await expect(install(window)).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    confirmed = true
    await expect(install(window)).resolves.toMatchObject({ phase: 'installing' })
    expect(backend.launch).toHaveBeenCalledOnce()
  })

  it('asks about a result window opened during saving and stops before final verification when the user declines', async () => {
    const { backend, site, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)
    const confirm = vi.fn(async () => false)
    site.setResultWindowConfirmation(confirm)

    const installing = install(window)
    await settle()
    answer(0)
    await settle()
    signals.extraWindows += 1
    site.registerReadonlyResultWindow(900)
    setWindowDirty(window, false)

    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    expect(confirm).toHaveBeenCalledExactlyOnceWith([900])
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
    expect(signals.restart).not.toHaveBeenCalled()
    expect(window.isDestroyed()).toBe(false)
  })

  it('settles documents, confirms the stable result identities, then verifies and launches in order', async () => {
    const { backend, site, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)
    const calls: string[] = []
    signals.extraWindows += 1
    site.registerReadonlyResultWindow(900)
    site.setResultWindowConfirmation(async () => { calls.push('confirmation'); return true })
    backend.withReadyInstaller.mockImplementationOnce(async (version, use) => {
      calls.push('final-verification')
      return use({ version, path: INSTALLER })
    })
    backend.launch.mockImplementationOnce(async () => { calls.push('launch') })
    signals.restart.mockImplementationOnce(async () => { calls.push('restart') })

    const installing = install(window)
    await settle()
    answer(0)
    await settle()
    calls.push('saved')
    setWindowDirty(window, false)

    await expect(installing).resolves.toMatchObject({ phase: 'installing' })
    expect(calls).toEqual(['saved', 'confirmation', 'final-verification', 'launch', 'restart'])
  })

  it('invalidates a pending confirmation when one result window replaces another and lets the user confirm again', async () => {
    const { backend, site, signals, install } = await world()
    const window = open()
    await ready(window)
    signals.extraWindows = 1
    const unregister = site.registerReadonlyResultWindow(900)
    const response = deferred()
    const confirm = vi.fn(async () => { await response.promise; return true })
    site.setResultWindowConfirmation(confirm)

    const installing = install(window)
    await settle()
    unregister()
    site.registerReadonlyResultWindow(901)
    response.resolve()

    await expect(installing).resolves.toMatchObject({ phase: 'ready', reason: 'not-confirmed' })
    expect(confirm).toHaveBeenCalledExactlyOnceWith([900])
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
    expect(signals.restart).not.toHaveBeenCalled()

    await expect(install(window)).resolves.toMatchObject({ phase: 'installing' })
    expect(confirm).toHaveBeenLastCalledWith([901])
    expect(backend.launch).toHaveBeenCalledOnce()
  })

  it.each(['added result', 'replaced result', 'transient result', 'dirty again', 'new dirty window', 'OLE', 'cancelled'] as const)(
    'does not launch when final verification finishes after: %s',
    async (change) => {
      const { backend, site, signals, install } = await world()
      const window = open()
      setWindowDirty(window, true)
      await ready(window)
      const calls: string[] = []
      const verification = deferred()
      signals.extraWindows = 1
      const unregister = site.registerReadonlyResultWindow(900)
      site.setResultWindowConfirmation(async () => { calls.push('confirmation'); return true })
      backend.withReadyInstaller.mockImplementationOnce(async (version, use) => {
        calls.push('final-verification')
        await verification.promise
        return use({ version, path: INSTALLER })
      })

      const installing = install(window)
      await settle()
      expect(mocks.asked).toBe(1)
      answer(0)
      await settle()
      setWindowDirty(window, false)
      await settle()
      expect(calls).toEqual(['confirmation', 'final-verification'])
      let reason: string
      if (change === 'added result') {
        signals.extraWindows += 1
        site.registerReadonlyResultWindow(901)
        reason = 'not-confirmed'
      } else if (change === 'replaced result') {
        unregister()
        site.registerReadonlyResultWindow(901)
        reason = 'not-confirmed'
      } else if (change === 'transient result') {
        const closeResult = site.registerReadonlyResultWindow(901)
        closeResult()
        reason = 'not-confirmed'
      } else if (change === 'dirty again') {
        setWindowDirty(window, true)
        reason = 'documents-changed'
      } else if (change === 'new dirty window') {
        setWindowDirty(open(), true)
        reason = 'documents-changed'
      } else if (change === 'OLE') {
        signals.ole = true
        reason = 'ole-active'
      } else {
        await getHandler('updates:cancel')(eventOf(window))
        reason = 'cancelled'
      }
      verification.resolve()
      await expect(installing).resolves.toMatchObject({ phase: 'ready', reason })
      expect(backend.launch).not.toHaveBeenCalled()
      expect(signals.restart).not.toHaveBeenCalled()
      expect(window.isDestroyed()).toBe(false)
    },
  )

  it('asks to save before a failed final verification and preserves the window', async () => {
    const { backend, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)
    backend.withReadyInstaller.mockRejectedValueOnce(new UpdateAttemptError('install', 'verification'))

    const installing = install(window)
    await settle()
    expect(mocks.asked).toBe(1)
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    answer(0)
    await settle()
    setWindowDirty(window, false)

    await expect(installing).resolves.toMatchObject({ phase: 'error', failure: 'install', reason: 'verification' })
    expect(backend.launch).not.toHaveBeenCalled()
    expect(signals.restart).not.toHaveBeenCalled()
    expect(window.isDestroyed()).toBe(false)
  })

  it.each(['quit', 'shutdown'] as const)('voids the confirmation when %s is signalled while the prompt is open', async (signal) => {
    const { backend, signals, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)

    const installing = install(window)
    await settle()
    expect(mocks.asked).toBe(1)
    for (const listener of signals[signal]) listener()
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'not-confirmed' })
    expect(backend.launch).not.toHaveBeenCalled()
    answer(2)
    await settle()

    // 退出被用户取消后可以重新确认；关机请求之后这一回不再安装
    const again = install(window)
    await settle()
    if (signal === 'quit') {
      expect(mocks.asked).toBe(2)
      answer(2)
    }
    await expect(again).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: signal === 'quit' ? 'save-cancelled' : 'not-confirmed' })
    expect(mocks.asked).toBe(signal === 'quit' ? 2 : 1)
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it('lets the user give up from the update entry while the prompt is open, and confirm again afterwards', async () => {
    const { backend, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)

    const installing = install(window)
    await settle()
    expect(mocks.asked).toBe(1)
    expect(await getHandler('updates:cancel')(eventOf(window))).toMatchObject({ phase: 'ready' })
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    expect(backend.launch).not.toHaveBeenCalled()
    // 提示还开着：用户把它关掉。等关窗流程收尾（标记复位）再确认下一次
    answer(2)
    await settle()

    const again = install(window)
    await settle()
    expect(mocks.asked).toBe(2)
    answer(0)
    await settle()
    setWindowDirty(window, false)
    await expect(again).resolves.toMatchObject({ phase: 'installing' })
    expect(backend.launch).toHaveBeenCalledOnce()
  })

  it('launches once however often the user confirms while the prompt is open', async () => {
    const { backend, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)

    const first = install(window)
    const second = install(window)
    await settle()
    const third = install(window)
    expect(mocks.asked).toBe(1)
    answer(0)
    await settle()
    setWindowDirty(window, false)
    for (const attempt of [first, second, third]) await expect(attempt).resolves.toMatchObject({ phase: 'installing' })
    expect(backend.withReadyInstaller).toHaveBeenCalledOnce()
    expect(backend.launch).toHaveBeenCalledOnce()
    expect(mocks.asked).toBe(1)
  })

  it('does not treat a request during the attempt as a second install or a new check', async () => {
    const { backend, install } = await world()
    const window = open()
    setWindowDirty(window, true)
    await ready(window)
    await getHandler('updates:check')(eventOf(window))
    await getHandler('updates:download')(eventOf(window))
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()

    const installing = install(window)
    await settle()
    expect(await getHandler('updates:check')(eventOf(window))).toMatchObject({ phase: 'ready' })
    expect(await getHandler('updates:download')(eventOf(window))).toMatchObject({ phase: 'ready' })
    await expect(getHandler('updates:install')(eventOf(window), '9.9.9')).resolves.toMatchObject({ failure: 'busy', reason: 'version-mismatch' })
    answer(2)
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'save-cancelled' })
    expect(backend.check).toHaveBeenCalledOnce()
    // 一次有效的确认也要等文档处理成功，取消保存不会进入最终复验。
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
  })
})
