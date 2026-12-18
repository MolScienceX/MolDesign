import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureActiveDraft, createMemoryDraftStore, removeSessionDrafts, startAutosave, type DraftRecord } from '../../packages/core/src/services/document/autosave'
import { recoveryService, restoreCrashRecovery } from '../../packages/core/src/services/document/crashRecovery'

const mocks = vi.hoisted(() => ({
  editor: { get: vi.fn(), getCanvasSnapshot: vi.fn(), setMolecule: vi.fn(), clearHistory: vi.fn() },
  document: {
    listeners: new Set<() => void>(),
    activeTabId: 'tab-1',
    boundEditorTabId: 'tab-1',
    draftId: 'draft-a',
    dirty: false,
    busy: false,
    revision: 0,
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
  enqueueCommand: (operation: () => Promise<boolean>) => operation(),
  markDirty: edit,
  reportError: vi.fn(),
  withSuppressedChanges: (operation: () => Promise<void>) => operation(),
}))
vi.mock('../../packages/core/src/services/document/documentTabs', () => ({ isPristineActiveTab: () => true }))
vi.mock('../../packages/core/src/services/document/documentPresentation', () => ({
  applyDocumentPresentation: vi.fn(),
  emptyColorOverrides: () => ({ mol: 'mol0', atoms: {}, bonds: {} }),
}))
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
    mocks.document.activeTabId = 'tab-1'
    mocks.document.boundEditorTabId = 'tab-1'
    mocks.document.draftId = 'draft-a'
    mocks.document.documentName = '未命名'
    mocks.document.documentId = null
    mocks.editor.get.mockReturnValue({})
    mocks.editor.getCanvasSnapshot.mockResolvedValue({ ket, presentation })
    store = createMemoryDraftStore()
  })

  afterEach(() => {
    autosave?.stop()
    autosave = undefined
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
