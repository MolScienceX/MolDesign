import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMainWindow, documentWindows, onWindowClosePrompt, onWindowDirty, setWindowDirty } from '../../shells/electron/main/window'

const mocks = vi.hoisted(() => ({
  response: 0,
  showMessageBox: vi.fn(),
  live: new Map<number, { destroy(): void }>(),
  sent: [] as unknown[][],
}))

type Listener = (...args: never[]) => void

/** 最小的事件源。工厂里不能引用外面导入的东西，所以不借 node:events。 */
function emitter() {
  const listeners = new Map<string, Listener[]>()
  const source = {
    on(event: string, listener: Listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
      return source
    },
    once(event: string, listener: Listener) {
      const once = (...args: never[]) => {
        listeners.set(event, (listeners.get(event) ?? []).filter((item) => item !== once))
        listener(...args)
      }
      return source.on(event, once)
    },
    emit(event: string, ...args: unknown[]) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(...(args as never[]))
    },
  }
  return source
}

/** BrowserWindow 的替身：close 先发 close 事件，没被拦下才真正关掉并发 closed。 */
vi.mock('electron', () => {
  class WebContents {
    mainFrame = {}
    private events = emitter()
    isDestroyed() { return false }
    send(...args: unknown[]) { mocks.sent.push(args) }
    setWindowOpenHandler() { /* 不开新窗口 */ }
    getURL() { return 'app://moldesign/' }
    reload() { /* 渲染端重载 */ }
    on(event: string, listener: Listener) { return this.events.on(event, listener) }
  }
  class BrowserWindow {
    static nextId = 1
    static fromId(id: number) { return mocks.live.get(id) ?? null }
    static getAllWindows() { return [...mocks.live.values()] }
    id = BrowserWindow.nextId++
    webContents = new WebContents()
    destroyed = false
    private events = emitter()
    isDestroyed() { return this.destroyed }
    loadURL() { return Promise.resolve() }
    isMaximized() { return false }
    focus() { /* 聚焦 */ }
    on(event: string, listener: Listener) { return this.events.on(event, listener) }
    once(event: string, listener: Listener) { return this.events.once(event, listener) }
    close() {
      const event = { prevented: false, preventDefault() { this.prevented = true } }
      this.events.emit('close', event)
      if (!event.prevented) this.destroy()
    }
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      mocks.live.delete(this.id)
      this.events.emit('closed')
    }
  }
  return {
    BrowserWindow,
    app: { getPath: () => 'C:\\tmp', on: vi.fn(), quit: vi.fn() },
    dialog: { showMessageBox: (mocks.showMessageBox = vi.fn(async () => ({ response: mocks.response }))) },
  }
})

type FakeWindow = ReturnType<typeof createMainWindow> & { id: number; destroy(): void }

function open(): FakeWindow {
  const window = createMainWindow() as FakeWindow
  mocks.live.set(window.id, window)
  return window
}

/** 等对话框那一串异步走完。 */
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve() }

afterEach(() => {
  for (const window of [...mocks.live.values()]) window.destroy()
  mocks.sent.length = 0
  mocks.showMessageBox.mockClear()
})

describe('window close prompt and dirty state', () => {
  it('closes a clean window without asking', async () => {
    const window = open()
    expect(documentWindows()).toEqual([expect.objectContaining({ id: window.id, dirty: false, unresponsive: false })])
    window.close()
    expect(window.isDestroyed()).toBe(true)
    expect(mocks.showMessageBox).not.toHaveBeenCalled()
    expect(documentWindows()).toEqual([])
  })

  it('asks before closing a dirty window and reports what the user chose', async () => {
    mocks.response = 2
    const window = open()
    setWindowDirty(window, true)
    const choices: Array<[number, string]> = []
    onWindowClosePrompt((id, choice) => choices.push([id, choice]))
    window.close()
    await settle()
    expect(window.isDestroyed()).toBe(false)
    expect(choices).toEqual([[window.id, 'cancel']])
    expect(mocks.sent).toEqual([])

    // 保存全部：让渲染端去保存，保存完由渲染端自己关窗
    mocks.response = 0
    window.close()
    await settle()
    expect(choices.at(-1)).toEqual([window.id, 'save'])
    expect(mocks.sent).toEqual([['menu:action', 'save-all-and-close']])

    // 不保存：让渲染端清掉草稿
    mocks.response = 1
    window.close()
    await settle()
    expect(choices.at(-1)).toEqual([window.id, 'discard'])
    expect(mocks.sent.at(-1)).toEqual(['menu:action', 'discard-drafts-and-close'])
    expect(window.isDestroyed()).toBe(false)
  })

  it('tells listeners when the unsaved flag changes, and only then', () => {
    const window = open()
    const changes: Array<[number, boolean]> = []
    const release = onWindowDirty((id, dirty) => changes.push([id, dirty]))
    setWindowDirty(window, true)
    setWindowDirty(window, true)
    setWindowDirty(window, false)
    expect(changes).toEqual([[window.id, true], [window.id, false]])
    expect(documentWindows()[0].dirty).toBe(false)
    release()
    setWindowDirty(window, true)
    expect(changes).toHaveLength(2)
  })

  it('ignores the unsaved flag of a window it does not know', () => {
    expect(() => setWindowDirty({ id: 4242 } as unknown as FakeWindow, true)).not.toThrow()
  })
})
