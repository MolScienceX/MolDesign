import { describe, expect, it } from 'vitest'
import type { UpdateReason } from '../../shared/softwareUpdates'
import { UpdateInstallSite, type ClosePromptChoice, type InstallSitePorts } from '../../shells/electron/main/updates/updateInstallSite'

type Window = { dirty: boolean; unresponsive: boolean }

/** 主进程现场替身：窗口表、事件监听和按顺序记下的动作。 */
function world() {
  const windows = new Map<number, Window>()
  const listeners = { prompt: [] as Array<(id: number, choice: ClosePromptChoice) => void>, dirty: [] as Array<(id: number, dirty: boolean) => void>, closed: [] as Array<(id: number) => void>, quit: [] as Array<() => void>, shutdown: [] as Array<() => void> }
  const actions: string[] = []
  const state = { ole: false, extraWindows: 0, onClose: undefined as ((id: number) => void) | undefined }
  const ports: InstallSitePorts = {
    documentWindows: () => [...windows].map(([id, window]) => ({ id, dirty: window.dirty, unresponsive: window.unresponsive, close: () => { actions.push(`close:${id}`); state.onClose?.(id) } })),
    openWindowCount: () => windows.size + state.extraWindows,
    oleActive: () => state.ole,
    onClosePrompt: (listener) => { listeners.prompt.push(listener); return () => undefined },
    onDirty: (listener) => { listeners.dirty.push(listener); return () => undefined },
    onClosed: (listener) => { listeners.closed.push(listener); return () => undefined },
    onQuit: (listener) => { listeners.quit.push(listener); return () => undefined },
    onShutdown: (listener) => { listeners.shutdown.push(listener); return () => undefined },
    restart: async () => { actions.push('restart') },
  }
  const emit = {
    prompt: (id: number, choice: ClosePromptChoice) => listeners.prompt.forEach((listener) => listener(id, choice)),
    dirty: (id: number, dirty: boolean) => { const window = windows.get(id); if (window) window.dirty = dirty; listeners.dirty.forEach((listener) => listener(id, dirty)) },
    closed: (id: number) => { windows.delete(id); listeners.closed.forEach((listener) => listener(id)) },
    quit: () => listeners.quit.forEach((listener) => listener()),
    shutdown: () => listeners.shutdown.forEach((listener) => listener()),
  }
  return {
    ports, actions, state, emit,
    open: (id: number, dirty = false, unresponsive = false) => windows.set(id, { dirty, unresponsive }),
    windows,
  }
}

async function pending<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 20))])
}

describe('update install site', () => {
  it('reports clean without closing anything when no document window is dirty', async () => {
    const w = world()
    w.open(1)
    w.open(2)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    expect(await site.settleDocuments()).toBe('clean')
    expect(w.actions).toEqual([])
    expect(site.changed()).toBeUndefined()
    site.end()
  })

  it('closes a dirty window through the existing prompt and waits until it is saved', async () => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    expect(await pending(settling)).toBe('pending')
    expect(w.actions).toEqual(['close:1'])
    w.emit.prompt(1, 'save')
    expect(await pending(settling)).toBe('pending')
    w.emit.dirty(1, false)
    expect(await settling).toBe('saved')
    site.end()
  })

  it('treats a window that closes on its own as settled', async () => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    w.state.onClose = (id) => w.emit.closed(id)
    expect(await site.settleDocuments()).toBe('saved')
    site.end()
  })

  it.each<ClosePromptChoice>(['cancel'])('stops when the user picks %s in the save prompt', async (choice) => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    w.emit.prompt(1, choice)
    expect(await settling).toBe('cancelled')
    expect(w.windows.get(1)?.dirty).toBe(true)
    site.end()
  })

  it('treats "do not save" as settled only after the window is no longer dirty', async () => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    w.emit.prompt(1, 'discard')
    expect(await pending(settling)).toBe('pending')
    w.emit.dirty(1, false)
    expect(await settling).toBe('saved')
    site.end()
  })

  it('stops when the renderer reports that saving did not complete', async () => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    w.emit.prompt(1, 'save')
    site.reportDocuments(1)
    expect(await settling).toBe('failed')
    // 别的窗口上报不算
    const other = site.settleDocuments()
    site.reportDocuments(2)
    expect(await pending(other)).toBe('pending')
    w.emit.prompt(1, 'cancel')
    expect(await other).toBe('cancelled')
    site.end()
  })

  it('does not try to save through an unresponsive renderer', async () => {
    const w = world()
    w.open(1, true, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    expect(await site.settleDocuments()).toBe('failed')
    expect(w.actions).toEqual([])
    site.end()
  })

  it('settles dirty windows one at a time and only the dirty ones', async () => {
    const w = world()
    w.open(1)
    w.open(2, true)
    w.open(3, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    expect(w.actions).toEqual(['close:2'])
    w.emit.prompt(2, 'save')
    w.emit.closed(2)
    await Promise.resolve()
    expect(w.actions).toEqual(['close:2', 'close:3'])
    w.emit.prompt(3, 'discard')
    w.emit.dirty(3, false)
    expect(await settling).toBe('saved')
    site.end()
  })

  it.each<[string, (w: ReturnType<typeof world>) => void, 'quit' | 'shutdown']>([
    ['a quit signal', (w) => w.emit.quit(), 'quit'],
    ['a shutdown or sign-out signal', (w) => w.emit.shutdown(), 'shutdown'],
  ])('aborts the wait when %s arrives, and never calls it an install', async (_label, signal, exit) => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    signal(w)
    expect(await settling).toBe('aborted')
    expect(site.exitReason()).toBe(exit)
    expect(await site.settleDocuments()).toBe('aborted')
    site.end()
  })

  it('ignores quit signals from before the attempt, but a shutdown stays in force', async () => {
    const w = world()
    const site = new UpdateInstallSite(w.ports)
    w.emit.quit()
    site.begin()
    expect(site.exitReason()).toBe('install')
    site.end()
    w.emit.shutdown()
    site.begin()
    expect(site.exitReason()).toBe('shutdown')
    expect(await site.settleDocuments()).toBe('aborted')
    site.end()
  })

  it('cancels a pending wait and reports it as cancelled', async () => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    site.cancel()
    expect(await settling).toBe('aborted')
    expect(site.exitReason()).toBe('cancelled')
    // 放手只对当次有效
    site.end()
    site.begin()
    expect(site.exitReason()).toBe('install')
    site.end()
  })

  it('ending the attempt releases a pending wait', async () => {
    const w = world()
    w.open(1, true)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    site.end()
    expect(await settling).toBe('aborted')
  })

  it.each<[string, (w: ReturnType<typeof world>, site: UpdateInstallSite) => void, UpdateReason]>([
    ['a clean background document becomes dirty', (w) => w.emit.dirty(2, true), 'documents-changed'],
    ['a new window opens', (w) => w.open(3), 'documents-changed'],
    ['an OLE object starts being edited', (w) => { w.state.ole = true }, 'ole-active'],
    ['a window nobody registered opens', (w) => { w.state.extraWindows = 1 }, 'unknown-window'],
  ])('reports %s as a change that stops the install', async (_label, change, reason) => {
    const w = world()
    w.open(1, true)
    w.open(2)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    expect(site.changed()).toBeUndefined()
    // 原本就脏的窗口保持脏，不算变化：流程正要处理它
    w.emit.dirty(1, true)
    expect(site.changed()).toBeUndefined()
    change(w, site)
    expect(site.changed()).toBe(reason)
    const settling = site.settleDocuments()
    expect(await settling).toBe('aborted')
    expect(w.actions).toEqual([])
    site.end()
  })

  it('aborts a pending save wait when a background document becomes dirty', async () => {
    const w = world()
    w.open(1, true)
    w.open(2)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    const settling = site.settleDocuments()
    w.emit.prompt(1, 'save')
    w.emit.dirty(2, true)
    w.emit.closed(1)
    expect(await settling).toBe('aborted')
    site.end()
  })

  it('counts only registered windows as read-only result windows', async () => {
    const w = world()
    w.open(1)
    const site = new UpdateInstallSite(w.ports)
    site.begin()
    await expect(site.confirmClosingResultWindows()).resolves.toBe(true)
    expect(site.readonlyResultWindows()).toBe(0)
    w.state.extraWindows = 1
    expect(site.changed()).toBe('unknown-window')
    const forget = site.registerReadonlyResultWindow(50)
    expect(site.readonlyResultWindows()).toBe(1)
    expect(site.changed()).toBe('not-confirmed')
    site.end()
    site.begin()
    expect(site.changed()).toBeUndefined()
    // 没有登记告知函数：遇到结果窗就停，不去关
    await expect(site.confirmClosingResultWindows()).resolves.toBe(false)
    const answers = [true, false]
    site.setResultWindowConfirmation(async () => answers.shift() ?? false)
    await expect(site.confirmClosingResultWindows()).resolves.toBe(true)
    await expect(site.confirmClosingResultWindows()).resolves.toBe(false)
    // 结果窗关掉后不再计数
    w.emit.closed(50)
    w.state.extraWindows = 0
    expect(site.readonlyResultWindows()).toBe(0)
    expect(site.changed()).toBe('not-confirmed')
    forget()
    expect(site.readonlyResultWindows()).toBe(0)
  })

  it('holds the last document window while an attempt is running, and lets go afterwards', async () => {
    const w = world()
    w.open(1, true)
    w.open(2)
    const site = new UpdateInstallSite(w.ports)
    expect(site.holdWindow(1)).toBe(false)
    site.begin()
    expect(site.holdWindow(1)).toBe(false)
    // 2 号窗口关掉之后，1 号成了最后一扇文档窗口
    w.emit.closed(2)
    expect(site.holdWindow(1)).toBe(true)
    expect(site.holdWindow(9)).toBe(false)
    // 已登记的结果窗不算文档窗口
    site.registerReadonlyResultWindow(50)
    expect(site.holdWindow(1)).toBe(true)
    site.end()
    expect(site.holdWindow(1)).toBe(false)
  })

  it('restarts through the ports and does nothing on its own', async () => {
    const w = world()
    const site = new UpdateInstallSite(w.ports)
    await site.restart()
    expect(w.actions).toEqual(['restart'])
  })
})
