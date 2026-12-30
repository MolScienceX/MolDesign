import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureActiveDraft, createMemoryDraftStore, removeSessionDrafts, setActiveAutosave, startAutosave, type DraftRecord } from '../../packages/core/src/services/document/autosave'
import { bindDocumentLifecycle, recoveryService, restoreCrashRecovery } from '../../packages/core/src/services/document/crashRecovery'
import { draftSaveFailureRevision, isDraftSaveFailed, resetDraftSaveNotices } from '../../packages/core/src/services/document/draftSaveNotice'

const mocks = vi.hoisted(() => ({
  editor: {
    get: vi.fn(), getCanvasSnapshot: vi.fn(), setMolecule: vi.fn(), clearHistory: vi.fn(),
    applyOptions: vi.fn(), applyColorOverrides: vi.fn(), setHighlights: vi.fn(),
  },
  document: {
    listeners: new Set<() => void>(),
    activeTabId: 'tab-1',
    boundEditorTabId: 'tab-1',
    draftId: 'draft-a',
    dirty: false,
    busy: false,
    revision: 0,
    suppressChanges: 0,
    history: {},
    documentName: '未命名',
    documentId: null,
    created: null,
    documentRef: null,
    filePath: null,
    recoverySource: null,
    documentStyle: {},
    pluginData: [],
    errorHandler: vi.fn(),
  },
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({ editorService: mocks.editor }))
vi.mock('../../packages/core/src/services/document/documentStore', () => ({
  documentStore: mocks.document,
  emit: () => { for (const listener of mocks.document.listeners) listener() },
  enqueueCommand: (operation: () => Promise<boolean>) => operation(),
  markDirty: edit,
  reportError: vi.fn(),
  withSuppressedChanges: (operation: () => Promise<void>) => operation(),
}))
vi.mock('../../packages/core/src/services/document/documentTabs', () => ({ isPristineActiveTab: () => true }))
vi.mock('../../packages/core/src/services/document/presentationIds', () => ({}))

const ket = '{"root":{"nodes":[]}}'
const presentation = { overrides: { mol: 'mol0', atoms: { 0: '#FF0000' }, bonds: {} }, highlights: [], brackets: [] }

function notifyChange(): void {
  for (const listener of mocks.document.listeners) listener()
}

function edit(): void {
  mocks.document.dirty = true
  mocks.document.revision++
  notifyChange()
}

function mockDocumentLifecycle() {
  const removeSuspend = vi.fn()
  const removeResume = vi.fn()
  const onSuspend = vi.fn<(checkpoint: () => Promise<void>) => () => void>(() => removeSuspend)
  const onResume = vi.fn<(listener: () => void) => () => void>(() => removeResume)
  const unbind = bindDocumentLifecycle({ onSuspend, onResume })
  return {
    suspend() {
      const checkpoint = onSuspend.mock.calls[0]?.[0]
      if (!checkpoint) throw new Error('没有注册挂起回调')
      return checkpoint()
    },
    resume() {
      const listener = onResume.mock.calls[0]?.[0]
      if (!listener) throw new Error('没有注册恢复回调')
      listener()
    },
    unbind,
    removeSuspend,
    removeResume,
  }
}

describe('automatic drafts', () => {
  let store: ReturnType<typeof createMemoryDraftStore>
  let autosave: ReturnType<typeof startAutosave> | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'))
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', new EventTarget())
    mocks.document.dirty = false
    mocks.document.busy = false
    mocks.document.revision = 0
    mocks.document.suppressChanges = 0
    mocks.document.activeTabId = 'tab-1'
    mocks.document.boundEditorTabId = 'tab-1'
    mocks.document.draftId = 'draft-a'
    mocks.document.documentName = '未命名'
    mocks.document.documentId = null
    mocks.document.errorHandler.mockClear()
    resetDraftSaveNotices()
    mocks.editor.get.mockReturnValue({})
    mocks.editor.getCanvasSnapshot.mockResolvedValue({ ket, presentation })
    store = createMemoryDraftStore()
  })

  afterEach(() => {
    autosave?.stop()
    autosave = undefined
    setActiveAutosave(null)
    resetDraftSaveNotices()
    vi.resetAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('编辑空闲 5 秒后写一次对齐的草稿', async () => {
    autosave = startAutosave({ store })
    edit()
    await vi.advanceTimersByTimeAsync(4999)
    expect(await store.list()).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledExactlyOnceWith('document')
    expect(await store.list()).toEqual([expect.objectContaining({
      draftId: 'draft-a', windowSessionId: autosave.windowSessionId, ket, styling: presentation.overrides,
      revision: 1, documentId: null,
    })])
  })

  it('每 2 秒持续编辑 70 秒时在第 60 秒写一次', async () => {
    const put = vi.spyOn(store, 'put')
    autosave = startAutosave({ store })
    edit()
    for (let elapsed = 2; elapsed <= 70; elapsed += 2) {
      await vi.advanceTimersByTimeAsync(2000)
      if (elapsed < 60) expect(put).not.toHaveBeenCalled()
      edit()
    }
    expect(put).toHaveBeenCalledTimes(1)
    expect((await store.list())[0]?.savedAt).toBe('2026-12-02T00:01:00.000Z')
  })

  it('dirty 清除时删除草稿', async () => {
    autosave = startAutosave({ store })
    edit()
    await autosave.flush()
    expect(await store.list()).toHaveLength(1)
    mocks.document.dirty = false
    notifyChange()
    await vi.advanceTimersByTimeAsync(0)
    expect(await store.list()).toEqual([])
  })

  it('命令忙碌时在 1 秒后重试', async () => {
    autosave = startAutosave({ store })
    mocks.document.busy = true
    edit()
    await vi.advanceTimersByTimeAsync(5000)
    expect(mocks.editor.getCanvasSnapshot).not.toHaveBeenCalled()
    expect(await store.list()).toEqual([])
    mocks.document.busy = false
    await vi.advanceTimersByTimeAsync(999)
    expect(await store.list()).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(await store.list()).toHaveLength(1)
  })

  it('标签切换持有 busy 时仍先保存即将离开的画布', async () => {
    autosave = startAutosave({ store })
    edit()
    mocks.document.busy = true
    await autosave.flush('tab-switch')
    expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', ket })])
  })

  describe('F-091 模拟壳挂起与恢复', () => {
    beforeEach(() => {
      autosave = startAutosave({ store })
      setActiveAutosave(autosave)
    })

    it('已落盘才完成挂起，干净文档不读画布，解绑同时释放两个订阅', async () => {
      const lifecycle = mockDocumentLifecycle()
      await lifecycle.suspend()
      expect(mocks.editor.getCanvasSnapshot).not.toHaveBeenCalled()
      expect(await store.list()).toEqual([])
      edit()
      await lifecycle.suspend()
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 1, ket })])
      lifecycle.unbind?.()
      expect(lifecycle.removeSuspend).toHaveBeenCalledOnce()
      expect(lifecycle.removeResume).toHaveBeenCalledOnce()
    })

    it('编辑器忙时挂起请求不能报已落盘，原定时器停止后恢复无需再编辑', async () => {
      const lifecycle = mockDocumentLifecycle()
      mocks.document.busy = true
      edit()
      await expect(lifecycle.suspend()).rejects.toThrow()
      expect(await store.list()).toEqual([])
      expect(mocks.editor.getCanvasSnapshot).not.toHaveBeenCalled()
      vi.clearAllTimers()
      mocks.document.busy = false
      lifecycle.resume()
      await vi.advanceTimersByTimeAsync(1000)
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 1, ket })])
    })

    it('活动稿写入失败保留错误，停止原定时器后从恢复通知补存', async () => {
      const lifecycle = mockDocumentLifecycle()
      vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('draft storage unavailable'))
      edit()
      await expect(lifecycle.suspend()).rejects.toThrow('draft storage unavailable')
      expect(isDraftSaveFailed('draft-a'), '挂起检查点实际写失败要置提示').toBe(true)
      expect(draftSaveFailureRevision('draft-a')).toBe(1)
      expect(await store.list()).toEqual([])
      vi.clearAllTimers()
      lifecycle.resume()
      await vi.advanceTimersByTimeAsync(1000)
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 1, ket })])
      expect(isDraftSaveFailed('draft-a'), '恢复通知后的真实补存成功要清提示').toBe(false)
    })

    it('挂起写入期间活动稿又有修改，旧修订落盘仍不算存妥', async () => {
      const lifecycle = mockDocumentLifecycle()
      const write = store.put.bind(store)
      let release!: () => void
      let begin!: () => void
      const writeStarted = new Promise<void>((resolve) => { begin = resolve })
      const blocked = new Promise<void>((resolve) => { release = resolve })
      vi.spyOn(store, 'put').mockImplementationOnce(async (record) => {
        begin()
        await blocked
        await write(record)
      })
      edit()
      const result = lifecycle.suspend()
      await writeStarted
      const latestKet = '{"root":{"nodes":[]},"testRevision":2}'
      mocks.editor.getCanvasSnapshot.mockResolvedValueOnce({ ket: latestKet, presentation })
      edit()
      release()
      await expect(result).rejects.toThrow()
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 1, ket })])
      vi.clearAllTimers()
      lifecycle.resume()
      await vi.advanceTimersByTimeAsync(1000)
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 2, ket: latestKet })])
    })

    it.each([true, false])('B 干净时挂起仍处理待存的 A（存储已恢复 %s）', async (available) => {
      const lifecycle = mockDocumentLifecycle()
      const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('draft storage unavailable'))
      edit()
      await expect(autosave?.flush('tab-switch')).rejects.toThrow('draft storage unavailable')
      mocks.document.activeTabId = 'tab-2'
      mocks.document.boundEditorTabId = 'tab-2'
      mocks.document.draftId = 'draft-b'
      mocks.document.revision = 0
      mocks.document.dirty = false
      notifyChange()
      vi.clearAllTimers()

      if (available) {
        await lifecycle.suspend()
      } else {
        put.mockRejectedValueOnce(new Error('draft storage still unavailable'))
        await expect(lifecycle.suspend()).rejects.toThrow()
        expect(await store.list()).toEqual([])
        lifecycle.resume()
        await vi.advanceTimersByTimeAsync(1000)
      }
      expect(put).toHaveBeenCalledTimes(available ? 2 : 3)
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 1, ket })])
      expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledOnce()
    })
  })

  it('F-095 切页写入失败时重试原稿的不可变快照，不再读取后来活动的画布', async () => {
    autosave = startAutosave({ store })
    edit()
    await autosave.flush()
    const changed = structuredClone(presentation)
    const latestKet = '{"root":{"nodes":[]},"testRevision":2}'
    mocks.editor.getCanvasSnapshot.mockResolvedValueOnce({ ket: latestKet, presentation: changed })
    const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('draft store unavailable'))
    edit()
    await expect(autosave.flush('tab-switch')).rejects.toThrow('draft store unavailable')
    expect((await store.list())[0]?.revision).toBe(1)

    changed.overrides.atoms[0] = '#000000'
    mocks.document.activeTabId = 'tab-2'
    mocks.document.boundEditorTabId = 'tab-2'
    mocks.document.draftId = 'draft-b'
    mocks.document.revision = 0
    mocks.document.dirty = false
    notifyChange()

    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenCalledTimes(2)
    expect(await store.list()).toEqual([expect.objectContaining({
      draftId: 'draft-a', revision: 2, ket: latestKet, styling: presentation.overrides,
    })])
  })

  it('F-095 较新快照存成后，不再补写同编号的较旧失败快照', async () => {
    autosave = startAutosave({ store })
    edit()
    const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('old write failed'))
    await expect(autosave.flush('tab-switch')).rejects.toThrow('old write failed')

    edit()
    await autosave.flush('tab-switch')
    await vi.advanceTimersByTimeAsync(1000)
    expect(put.mock.calls.map(([record]) => record.revision)).toEqual([1, 2])
    expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 2 })])
  })

  it.each(['保存或撤销至保存点', '明确放弃', '关窗放弃'])('F-095 %s 后待写旧草稿不会重建', async (cleanup) => {
    const scheduler = startAutosave({ store })
    autosave = scheduler
    edit()
    await scheduler.flush()
    const [original] = await store.list()
    const other = { ...original, draftId: 'other-draft', windowSessionId: 'other-session' }
    await store.put(other)
    edit()
    const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('draft store unavailable'))
    await expect(scheduler.flush('tab-switch')).rejects.toThrow('draft store unavailable')

    if (cleanup === '保存或撤销至保存点') {
      mocks.document.dirty = false
      notifyChange()
    } else if (cleanup === '明确放弃') {
      await scheduler.removeDraft(original.draftId)
    } else {
      await scheduler.removeSessionDrafts()
    }
    await vi.advanceTimersByTimeAsync(1000)
    expect(isDraftSaveFailed('draft-a'), `${cleanup} 后不再保留草稿失败提示`).toBe(false)
    expect(put).toHaveBeenCalledTimes(1)
    expect(await store.list()).toEqual([other])
  })

  it('已经保存的草稿按原编号删除，即使保存命令仍持有 busy 后立刻换标签', async () => {
    autosave = startAutosave({ store })
    edit()
    await autosave.flush()
    mocks.document.busy = true
    mocks.document.dirty = false
    notifyChange()
    mocks.document.activeTabId = 'tab-2'
    mocks.document.boundEditorTabId = 'tab-2'
    mocks.document.draftId = 'draft-b'
    notifyChange()
    await vi.advanceTimersByTimeAsync(0)
    expect(await store.list()).toEqual([])
  })

  it('异步快照期间修订变化时不写入旧草稿', async () => {
    edit()
    let finish!: (value: { ket: string; presentation: typeof presentation }) => void
    mocks.editor.getCanvasSnapshot.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const capture = captureActiveDraft(store)
    edit()
    finish({ ket, presentation })
    expect(await capture).toBe('skipped')
    expect(await store.list()).toEqual([])
  })

  it('只将最近 30 秒有心跳的窗口视为活动会话', async () => {
    const now = Date.now()
    await store.heartbeat('expired', now - 30_001)
    await store.heartbeat('boundary', now - 30_000)
    await store.heartbeat('recent', now - 29_999)
    autosave = startAutosave({ store })
    expect(await store.liveSessions(now, 30_000)).toEqual(new Set(['recent', autosave.windowSessionId]))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await store.liveSessions(Date.now(), 30_000)).toEqual(new Set([autosave.windowSessionId]))
  })

  it('关窗放弃时只删除本会话的草稿', async () => {
    autosave = startAutosave({ store })
    edit()
    await autosave.flush()
    const [record] = await store.list()
    const other: DraftRecord = { ...record, draftId: 'other-draft', windowSessionId: 'other-session' }
    await store.put(other)
    await removeSessionDrafts(store, autosave.windowSessionId)
    expect(await store.list()).toEqual([other])
  })

  it('放弃后等待已开始的写入再清除，阻止新的采集重新创建草稿', async () => {
    autosave = startAutosave({ store })
    const write = store.put.bind(store)
    let finish!: () => void
    const blocked = new Promise<void>((resolve) => { finish = resolve })
    let entered!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.spyOn(store, 'put').mockImplementationOnce(async (record) => {
      entered()
      await blocked
      await write(record)
    })

    edit()
    const inFlight = autosave.flush()
    await started
    const discard = autosave.removeSessionDrafts()
    const next = autosave.flush()
    finish()
    await Promise.all([inFlight, discard, next])

    expect(await store.list()).toEqual([])
    expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledTimes(1)
  })

  describe('F-093 处置前核对归属并保护原记录', () => {
    const original: DraftRecord = {
      version: 1, draftId: 'foreign-draft', windowSessionId: 'foreign-session',
      revision: 10, savedAt: '2026-12-01T00:00:00Z', documentName: '原稿', documentId: null,
      created: null, source: null, recoverySource: null, ket,
      styling: { mol: 'mol0', atoms: {}, bonds: {} }, highlights: [], brackets: [],
      style: { showStereoFlags: false }, pluginData: [],
    }

    beforeEach(async () => {
      await store.put(original)
    })

    async function expectCandidate(record: DraftRecord): Promise<void> {
      await vi.waitFor(() => expect(recoveryService.getSnapshot()).toContainEqual(record))
    }

    it('副本落盘失败后原稿仍在，可刷新并选择稍后处理', async () => {
      vi.spyOn(store, 'heldSessionLocks').mockResolvedValue(new Set())
      const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('copy write failed'))
      const remove = vi.spyOn(store, 'removeRecoverableDrafts')
      const restoring = restoreCrashRecovery(store)
      await expectCandidate(original)
      const offered = recoveryService.getSnapshot()
      recoveryService.resolve({ action: 'restore', draftIds: [original.draftId] })
      await vi.waitFor(() => {
        expect(recoveryService.getSnapshot()).not.toBe(offered)
        expect(recoveryService.getSnapshot()).toContainEqual(original)
      })
      expect(put).toHaveBeenCalledOnce()
      expect(remove).not.toHaveBeenCalled()
      expect(await store.list()).toEqual([original])
      recoveryService.resolve({ action: 'later' })
      expect(await restoring).toBe(false)
    })

    it('复核前锁查询失效时废止旧决定，放弃也不删归属不明的稿', async () => {
      vi.spyOn(store, 'heldSessionLocks').mockResolvedValueOnce(new Set()).mockResolvedValue(null)
      const remove = vi.spyOn(store, 'removeRecoverableDrafts')
      const restoring = restoreCrashRecovery(store)
      await expectCandidate(original)
      const offered = recoveryService.getSnapshot()
      recoveryService.resolve({ action: 'restore', draftIds: [original.draftId] })
      await vi.waitFor(() => {
        expect(recoveryService.getSnapshot()).not.toBe(offered)
        expect(recoveryService.getSnapshot()).toContainEqual(original)
      })
      expect(mocks.editor.setMolecule).not.toHaveBeenCalled()
      const uncertain = recoveryService.getSnapshot()
      recoveryService.resolve({ action: 'discard', draftIds: [original.draftId] })
      await vi.waitFor(() => {
        expect(recoveryService.getSnapshot()).not.toBe(uncertain)
        expect(recoveryService.getSnapshot()).toContainEqual(original)
      })
      expect(remove.mock.calls.every(([records]) => records.length === 0)).toBe(true)
      recoveryService.resolve({ action: 'restore', draftIds: [original.draftId] })
      expect(await restoring).toBe(true)
      expect(await store.list()).toEqual([original, expect.objectContaining({ draftId: 'draft-a', ket })])
    })

    it('整批放弃在核对后遇到其中一稿更新时两份均保留', async () => {
      vi.spyOn(store, 'heldSessionLocks').mockResolvedValue(new Set())
      const companion = { ...original, draftId: 'foreign-companion', documentName: '另一份原稿' }
      await store.put(companion)
      const newer = { ...original, revision: 11, savedAt: '2026-12-01T00:00:01Z' }
      const remove = store.removeRecoverableDrafts.bind(store)
      vi.spyOn(store, 'removeRecoverableDrafts').mockImplementationOnce(async (records) => {
        await store.put(newer)
        return remove(records)
      })
      const restoring = restoreCrashRecovery(store)
      await expectCandidate(companion)
      recoveryService.resolve({ action: 'discard', draftIds: [original.draftId, companion.draftId] })
      await expectCandidate(newer)
      expect(await store.list()).toEqual([newer, companion])
      recoveryService.resolve({ action: 'later' })
      expect(await restoring).toBe(false)
    })

    it('副本落盘与删原稿之间出现同修订新会话时不清原稿', async () => {
      vi.spyOn(store, 'heldSessionLocks').mockResolvedValue(new Set())
      const newer = { ...original, windowSessionId: 'replacement-session' }
      const remove = store.removeRecoverableDrafts.bind(store)
      vi.spyOn(store, 'removeRecoverableDrafts').mockImplementationOnce(async (records) => {
        await store.put(newer)
        return remove(records)
      })
      const restoring = restoreCrashRecovery(store)
      await expectCandidate(original)
      recoveryService.resolve({ action: 'restore', draftIds: [original.draftId] })
      await expectCandidate(newer)
      expect(await store.list()).toEqual([newer, expect.objectContaining({ draftId: 'draft-a', ket })])
      recoveryService.resolve({ action: 'later' })
      expect(await restoring).toBe(true)
    })

    it('重启同一渲染器的调度器时，在途草稿写入仍受原会话锁保护', async () => {
      const held = new Set<string>()
      const request = vi.fn(async (name: string, _options: LockOptions, granted: LockGrantedCallback<unknown>) => {
        held.add(name)
        try {
          return await granted({ name, mode: 'exclusive' })
        } finally {
          held.delete(name)
        }
      })
      vi.stubGlobal('navigator', { locks: { request } })
      vi.resetModules()
      const { startAutosave: startRendererAutosave } = await import('../../packages/core/src/services/document/autosave')
      const first = startRendererAutosave({ store })
      autosave = first
      const lockName = `moldesign:autosave:${first.windowSessionId}`
      expect(held).toContain(lockName)

      let enter!: () => void
      let release!: () => void
      const started = new Promise<void>((resolve) => { enter = resolve })
      const blocked = new Promise<void>((resolve) => { release = resolve })
      const write = store.put.bind(store)
      vi.spyOn(store, 'put').mockImplementationOnce(async (record) => {
        enter()
        await blocked
        await write(record)
      })
      edit()
      const capturing = first.flush()
      await started
      try {
        first.stop()
        await vi.advanceTimersByTimeAsync(0)
        expect(held).toContain(lockName)
      } finally {
        release()
        await capturing
      }

      autosave = startRendererAutosave({ store })
      expect(autosave.windowSessionId).toBe(first.windowSessionId)
      expect(held).toContain(lockName)
      expect(request).toHaveBeenCalledOnce()
      edit()
      await autosave.flush()
      expect(await store.list()).toContainEqual(expect.objectContaining({
        draftId: 'draft-a', revision: 2, lockedSessionId: first.windowSessionId,
      }))
    })

    it('待写快照在存储重试时按刚获授的会话锁重新标记', async () => {
      let grant!: () => void
      const request = vi.fn((name: string, _options: LockOptions, granted: LockGrantedCallback<unknown>) =>
        new Promise((resolve) => { grant = () => resolve(granted({ name, mode: 'exclusive' })) }))
      vi.stubGlobal('navigator', { locks: { request } })
      vi.resetModules()
      const { startAutosave: startRendererAutosave } = await import('../../packages/core/src/services/document/autosave')
      autosave = startRendererAutosave({ store })
      const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('storage unavailable'))
      edit()
      await expect(autosave.flush()).rejects.toThrow('storage unavailable')
      expect(put.mock.calls[0]?.[0]).toHaveProperty('lockedSessionId', null)
      grant()
      await vi.advanceTimersByTimeAsync(1000)
      expect(put).toHaveBeenCalledTimes(2)
      expect(await store.list()).toContainEqual(expect.objectContaining({
        draftId: 'draft-a', revision: 1, lockedSessionId: autosave.windowSessionId,
      }))
      expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledOnce()
    })
  })

  describe('草稿失败标签提示', () => {
    it('正式保存后图稿继续打开，下一修订写失败仍提示', async () => {
      autosave = startAutosave({ store })
      edit()
      await autosave.flush()
      // OLE 提交成功会显式清理当前稿；后续标签取消保存时，窗口仍可继续编辑。
      mocks.document.dirty = false
      notifyChange()
      await autosave.removeDraft('draft-a')
      expect(await store.list()).toEqual([])

      vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('new draft write failed'))
      edit()
      await expect(autosave.flush()).rejects.toThrow('new draft write failed')
      expect(draftSaveFailureRevision('draft-a')).toBe(2)
    })

    it('活动稿空闲 5 秒的自动写入失败就在该稿置提示，不弹全局错误', async () => {
      autosave = startAutosave({ store })
      const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('quota exceeded'))
      edit()
      await vi.advanceTimersByTimeAsync(5000)
      expect(put).toHaveBeenCalledOnce()
      expect(isDraftSaveFailed('draft-a')).toBe(true)
      expect(draftSaveFailureRevision('draft-a')).toBe(1)
      expect(mocks.document.errorHandler).not.toHaveBeenCalled()
    })

    it('实际写失败只置一条、同稿后续失败合并，真实补存成功才清除且不占通用错误 Toast', async () => {
      autosave = startAutosave({ store })
      const original = store.put.bind(store)
      let failing = true
      const put = vi.spyOn(store, 'put').mockImplementation(async (record) => {
        if (failing) throw new Error('draft storage unavailable')
        await original(record)
      })
      edit()
      window.dispatchEvent(new Event('blur'))
      await vi.advanceTimersByTimeAsync(0)
      expect(put).toHaveBeenCalledTimes(1)
      expect(isDraftSaveFailed('draft-a')).toBe(true)
      expect(draftSaveFailureRevision('draft-a')).toBe(1)
      expect(await store.list()).toEqual([])
      expect(mocks.document.errorHandler, '失败由标签提示承载，不弹全局 Toast').not.toHaveBeenCalled()

      edit()
      window.dispatchEvent(new Event('blur'))
      await vi.advanceTimersByTimeAsync(0)
      expect(put.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(isDraftSaveFailed('draft-a')).toBe(true)
      expect(draftSaveFailureRevision('draft-a')).toBe(2)
      expect(mocks.document.errorHandler).not.toHaveBeenCalled()

      failing = false
      await vi.advanceTimersByTimeAsync(1000)
      expect(isDraftSaveFailed('draft-a')).toBe(false)
      expect(draftSaveFailureRevision('draft-a')).toBeNull()
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 2 })])
      expect(mocks.document.errorHandler).not.toHaveBeenCalled()
    })

    it('命令忙、排队和快照过期跳过都不算实际写失败，不置提示', async () => {
      autosave = startAutosave({ store })
      const put = vi.spyOn(store, 'put')
      mocks.document.busy = true
      edit()
      await vi.advanceTimersByTimeAsync(5000)
      expect(put).not.toHaveBeenCalled()
      expect(isDraftSaveFailed('draft-a'), '忙不是写失败').toBe(false)
      mocks.document.busy = false
      await vi.advanceTimersByTimeAsync(1000)
      expect(put).toHaveBeenCalledOnce()
      expect(isDraftSaveFailed('draft-a')).toBe(false)
      expect(await store.list()).toHaveLength(1)

      let finish!: (value: { ket: string; presentation: typeof presentation }) => void
      mocks.editor.getCanvasSnapshot.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
      edit()
      const skipped = autosave.flush()
      edit()
      finish({ ket, presentation })
      await expect(skipped).resolves.toBeUndefined()
      expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledTimes(2)
      expect(isDraftSaveFailed('draft-a'), '修订已变、写入跳过不算写失败').toBe(false)
    })

    it('较新修订失败后，较旧修订的成功迟到不得清除提示', async () => {
      autosave = startAutosave({ store })
      const original = store.put.bind(store)
      let staleStarted!: () => void
      let releaseStale!: () => void
      const started = new Promise<void>((resolve) => { staleStarted = resolve })
      const blocked = new Promise<void>((resolve) => { releaseStale = resolve })
      const put = vi.spyOn(store, 'put')
        .mockImplementationOnce(async (record) => {
          staleStarted()
          await blocked
          await original(record)
        })
        .mockRejectedValueOnce(new Error('newer revision failed'))
        .mockImplementation(async (record) => original(record))

      edit()
      const stale = captureActiveDraft(store)
      await started
      edit()
      await expect(autosave.flush()).rejects.toThrow('newer revision failed')
      expect(isDraftSaveFailed('draft-a')).toBe(true)
      expect(draftSaveFailureRevision('draft-a')).toBe(2)

      releaseStale()
      await expect(stale).resolves.toBe('saved')
      expect(isDraftSaveFailed('draft-a'), '旧修订 rev1 成功不能清 rev2 的失败').toBe(true)
      expect(draftSaveFailureRevision('draft-a')).toBe(2)
      await vi.advanceTimersByTimeAsync(1000)
      expect(isDraftSaveFailed('draft-a')).toBe(false)
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 2 })])
      expect(put.mock.calls.map(([record]) => record.revision)).toEqual([1, 2, 2])
    })

    it('较新修订已成功后，较旧修订的失败迟到不得复活提示', async () => {
      autosave = startAutosave({ store })
      const original = store.put.bind(store)
      let staleStarted!: () => void
      let rejectStale!: () => void
      const started = new Promise<void>((resolve) => { staleStarted = resolve })
      const blocked = new Promise<void>((resolve) => { rejectStale = resolve })
      vi.spyOn(store, 'put')
        .mockImplementationOnce(async () => {
          staleStarted()
          await blocked
          throw new Error('stale revision failed')
        })
        .mockImplementation(async (record) => original(record))

      edit()
      const stale = captureActiveDraft(store)
      await started
      edit()
      await autosave.flush()
      expect(isDraftSaveFailed('draft-a')).toBe(false)
      expect(await store.list()).toEqual([expect.objectContaining({ draftId: 'draft-a', revision: 2 })])

      rejectStale()
      await expect(stale).rejects.toThrow('stale revision failed')
      expect(isDraftSaveFailed('draft-a'), '旧修订 rev1 失败不能复活已由 rev2 成功清除的提示').toBe(false)
      expect(draftSaveFailureRevision('draft-a')).toBeNull()
    })
  })

  it.each(['legacy-active', 'legacy-local'] as const)('恢复 %s 并在新草稿可用后清理旧记录', async (draftId) => {
    const legacy = { token: 'old-token', ket, name: '原稿.mold', recoverySource: 'C:/drawings/原稿.mold', pluginData: [] }
    let oldSlot = draftId === 'legacy-active' ? legacy : undefined
    const local = new Map(draftId === 'legacy-local' ? [['moldesign:crash-recovery', JSON.stringify(legacy)]] : [])
    vi.stubGlobal('localStorage', { getItem: (key: string) => local.get(key) ?? null, removeItem: (key: string) => local.delete(key) })
    vi.stubGlobal('indexedDB', { open: () => {
      const open = { onsuccess: () => undefined, result: {
        close: vi.fn(),
        transaction() {
          const transaction = {
            oncomplete: () => undefined,
            objectStore: () => ({
              get: () => {
                const request = { result: oldSlot, onsuccess: () => undefined }
                void Promise.resolve().then(() => {
                  request.onsuccess()
                  transaction.oncomplete()
                })
                return request
              },
              delete: () => { oldSlot = undefined },
            }),
          }
          return transaction
        },
      } }
      void Promise.resolve().then(() => open.onsuccess())
      return open
    } })

    const restoring = restoreCrashRecovery(store)
    await vi.waitFor(() => expect(recoveryService.getSnapshot()).toEqual([expect.objectContaining({ draftId, ket })]))
    recoveryService.resolve({ action: 'restore', draftIds: [draftId] })
    expect(await restoring).toBe(true)
    expect(mocks.editor.setMolecule).toHaveBeenCalledExactlyOnceWith(ket)
    expect(mocks.document.documentName).toBe('原稿-恢复副本.mold')
    expect(mocks.document.recoverySource).toEqual(expect.objectContaining({ localPath: 'C:/drawings/原稿.mold' }))
    expect((await store.list())[0]).toEqual(expect.objectContaining({ draftId: 'draft-a', ket }))
    expect(oldSlot).toBeUndefined()
    expect(local.size).toBe(0)
  })
})
