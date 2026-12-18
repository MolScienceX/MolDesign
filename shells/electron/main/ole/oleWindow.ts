import type { BrowserWindow } from 'electron'
import { createMainWindow } from '../window'
import { closeOleSession } from './oleIpcClient'

const oleWindows = new Map<string, BrowserWindow>()
const pendingWindowSessions = new Map<number, string>()
let closingSessions = 0

/** 是否有 OLE 嵌入对象仍被占用：编辑窗口还开着，或者窗口关了、会话还没关完。安装更新前用它核对。 */
export function hasLiveOleSessions(): boolean {
  for (const window of oleWindows.values()) {
    if (!window.isDestroyed()) return true
  }
  return closingSessions > 0
}

export function notifyOleRendererReady(windowId: number): void {
  const sessionId = pendingWindowSessions.get(windowId)
  if (!sessionId) return
  const window = oleWindows.get(sessionId)
  if (!window || window.isDestroyed()) {
    pendingWindowSessions.delete(windowId)
    return
  }
  pendingWindowSessions.delete(windowId)
  window.webContents.send('ole:session', sessionId)
}

export function openOleWindow(sessionId: string): BrowserWindow {
  const existing = oleWindows.get(sessionId)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return existing
  }

  const window = createMainWindow('ole')
  oleWindows.set(sessionId, window)
  pendingWindowSessions.set(window.id, sessionId)
  window.once('closed', () => {
    pendingWindowSessions.delete(window.id)
    oleWindows.delete(sessionId)
    // 会话关完之前仍算占用
    closingSessions += 1
    void closeOleSession(sessionId).finally(() => { closingSessions -= 1 })
  })
  return window
}
