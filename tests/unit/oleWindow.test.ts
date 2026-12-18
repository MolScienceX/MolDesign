import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasLiveOleSessions, notifyOleRendererReady, openOleWindow } from '../../shells/electron/main/ole/oleWindow'

type FakeWindow = {
  readonly id: number
  readonly sent: unknown[][]
  readonly focused: () => number
  isDestroyed(): boolean
  close(): void
}

const mocks = vi.hoisted(() => ({
  windows: [] as Array<{ id: number }>,
  closeOleSession: vi.fn<(sessionId: string) => Promise<void>>(),
}))

vi.mock('../../shells/electron/main/window', () => ({
  createMainWindow: () => {
    let onClosed = () => { /* 还没登记 */ }
    let focused = 0
    const window = {
      id: mocks.windows.length + 1,
      destroyed: false,
      sent: [] as unknown[][],
      webContents: { send: (...args: unknown[]) => { window.sent.push(args) } },
      isDestroyed: () => window.destroyed,
      focus: () => { focused += 1 },
      focused: () => focused,
      once: (_event: string, listener: () => void) => { onClosed = listener },
      close: () => { window.destroyed = true; onClosed() },
    }
    mocks.windows.push(window)
    return window
  },
}))

vi.mock('../../shells/electron/main/ole/oleIpcClient', () => ({ closeOleSession: mocks.closeOleSession }))

/** 可手动完成的 Promise。 */
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => { resolve = res })
  return { promise, resolve }
}

/** 让关会话的那一串异步走完。 */
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve() }

const opened = (sessionId: string) => openOleWindow(sessionId) as unknown as FakeWindow

beforeEach(() => {
  mocks.windows.length = 0
  mocks.closeOleSession.mockReset().mockResolvedValue(undefined)
})

describe('OLE sessions as the update install check sees them', () => {
  it('counts nothing before any OLE window is opened', () => {
    expect(hasLiveOleSessions()).toBe(false)
    expect(mocks.closeOleSession).not.toHaveBeenCalled()
  })

  it('counts an OLE window as a live session, with one window per session', () => {
    expect(hasLiveOleSessions()).toBe(false)
    const window = opened('session-1')
    expect(hasLiveOleSessions()).toBe(true)
    // 同一个会话再打开只是聚焦已有的窗口
    expect(opened('session-1')).toBe(window)
    expect(window.focused()).toBe(1)
    expect(mocks.windows).toHaveLength(1)
  })

  it('stops counting a session once its window is closed and the session has been closed too', async () => {
    const first = opened('session-1')
    const second = opened('session-2')
    first.close()
    expect(mocks.closeOleSession).toHaveBeenCalledExactlyOnceWith('session-1')
    await settle()
    // 另一扇还开着
    expect(hasLiveOleSessions()).toBe(true)
    second.close()
    await settle()
    expect(hasLiveOleSessions()).toBe(false)
  })

  it('keeps counting a session while its close is still running', async () => {
    const closing = deferred()
    mocks.closeOleSession.mockImplementationOnce(() => closing.promise)
    const window = opened('session-1')
    window.close()
    await settle()
    expect(hasLiveOleSessions()).toBe(true)
    closing.resolve()
    await settle()
    expect(hasLiveOleSessions()).toBe(false)
  })
})

describe('OLE session window', () => {
  it('hands the session to its own window once, when its renderer is ready', () => {
    const window = opened('session-1')
    notifyOleRendererReady(424242)
    expect(window.sent).toEqual([])
    notifyOleRendererReady(window.id)
    notifyOleRendererReady(window.id)
    expect(window.sent).toEqual([['ole:session', 'session-1']])
  })
})
