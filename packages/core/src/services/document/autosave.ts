import type { DocumentStyle } from '../../../../../shared/preferences'
import type { ColorOverrideMap, HighlightData } from '../../ketcher/editorAdapter'
import { editorService } from '../../ketcher/editorService'
import { pathReference, type DocumentReference } from '../../platform/documents'
import { documentStore, emit } from './documentStore'
import { markDraftSaveFailure, markDraftSaveSuccess, resetDraftSaveNotices, retireDraftSaveNotice } from './draftSaveNotice'
import type { BracketObject, EquipmentObject, PlateObject } from './graphics'
import type { MoldPluginData } from './mold/pluginData'
import { finishRetainedDraftHandoff, keepRetainedDraft } from './retainedDrafts'

export interface DraftRecord {
  version: 1
  draftId: string
  windowSessionId: string
  /** Missing on historical records. New writes store the held session ID or null. */
  lockedSessionId?: string | null
  savedAt: string
  revision: number
  documentName: string
  documentId: string | null
  created: string | null
  source: DocumentReference | null
  recoverySource: DocumentReference | string | null
  ket: string
  styling: ColorOverrideMap
  highlights: HighlightData[]
  brackets: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
  style: DocumentStyle
  pluginData: readonly MoldPluginData[]
}

export interface DraftStore {
  put(record: DraftRecord): Promise<void>
  remove(draftId: string): Promise<void>
  list(): Promise<DraftRecord[]>
  heartbeat(windowSessionId: string, at: number): Promise<void>
  liveSessions(now: number, maxAgeMs: number): Promise<Set<string>>
  heldSessionLocks(): Promise<Set<string> | null>
  removeRecoverableDrafts(records: readonly DraftRecord[], alsoCheck?: readonly DraftRecord[]): Promise<boolean>
}

type StoreName = 'drafts' | 'tab-drafts' | 'sessions'
type SessionRecord = { windowSessionId: string; heartbeatAt: number }
type CaptureResult = 'saved' | 'removed' | 'busy' | 'skipped'
type CheckpointResult = 'saved' | 'pending' | 'nothing'
const sessionLockPrefix = 'moldesign:autosave:'
const acknowledgedDraftWriteFailures = new WeakSet<object>()

function acknowledgeDraftWriteFailure(error: unknown): void {
  if ((typeof error === 'object' && error !== null) || typeof error === 'function') {
    acknowledgedDraftWriteFailures.add(error as object)
  }
}

function isAcknowledgedDraftWriteFailure(error: unknown): boolean {
  return ((typeof error === 'object' && error !== null) || typeof error === 'function') &&
    acknowledgedDraftWriteFailures.has(error as object)
}

function openRecoveryDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('moldesign-recovery', 2)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('drafts')) database.createObjectStore('drafts')
      database.createObjectStore('tab-drafts', { keyPath: 'draftId' })
      database.createObjectStore('sessions', { keyPath: 'windowSessionId' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function withRecoveryStore<T>(name: StoreName, mode: IDBTransactionMode, operate: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openRecoveryDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(name, mode)
      const request = operate(transaction.objectStore(name))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error ?? new Error('草稿事务已中止'))
    })
  } finally {
    database.close()
  }
}

function recentSessions(records: Iterable<SessionRecord>, now: number, maxAgeMs: number): Set<string> {
  const live = new Set<string>()
  for (const { windowSessionId, heartbeatAt } of records) {
    if (now - heartbeatAt < maxAgeMs) live.add(windowSessionId)
  }
  return live
}

export function sameDraftVersion(expected: DraftRecord, actual: DraftRecord | undefined): boolean {
  return actual?.draftId === expected.draftId && actual.windowSessionId === expected.windowSessionId &&
    actual.revision === expected.revision && actual.savedAt === expected.savedAt &&
    Object.hasOwn(actual, 'lockedSessionId') === Object.hasOwn(expected, 'lockedSessionId') &&
    Object.is(actual.lockedSessionId, expected.lockedSessionId)
}

export function canRetireDraft(record: DraftRecord): boolean {
  const { windowSessionId, lockedSessionId } = record
  if (!windowSessionId) return false
  // A missing field retains historical behavior. A present, invalid marker never authorizes deletion.
  return !Object.hasOwn(record, 'lockedSessionId') ||
    (typeof lockedSessionId === 'string' && lockedSessionId.trim().length > 0 && lockedSessionId === windowSessionId)
}

async function heldSessionLocks(): Promise<Set<string> | null> {
  try {
    const snapshot = await navigator.locks?.query()
    if (!snapshot?.held) return null
    return new Set(snapshot.held.flatMap(({ name }) =>
      name?.startsWith(sessionLockPrefix) ? [name.slice(sessionLockPrefix.length)] : []))
  } catch {
    return null
  }
}

async function deleteMatchingDrafts(records: readonly DraftRecord[], alsoCheck: readonly DraftRecord[]): Promise<boolean> {
  const expected = [...records, ...alsoCheck]
  let removed = false
  await withRecoveryStore('tab-drafts', 'readwrite', (store) => {
    const reads = expected.map(({ draftId }) => store.get(draftId))
    let remaining = reads.length
    let changed = false
    reads.forEach((request, index) => {
      request.onsuccess = () => {
        changed ||= !sameDraftVersion(expected[index], request.result)
        if (--remaining !== 0 || changed) return
        for (const { draftId } of records) store.delete(draftId)
        removed = true
      }
    })
    return reads[0]
  })
  return removed
}

async function removeRecoverableDrafts(records: readonly DraftRecord[], alsoCheck: readonly DraftRecord[] = []): Promise<boolean> {
  if (!records.length) return true
  const locks = navigator.locks
  if (!locks || !records.every(canRetireDraft)) return false
  const sessions = [...new Set(records.map(({ windowSessionId }) => windowSessionId))]

  async function removeWithLocks(index: number): Promise<boolean> {
    if (index === sessions.length) return deleteMatchingDrafts(records, alsoCheck)
    let entered = false
    try {
      // Hold each source session's lock through the conditional transaction.
      return await locks.request(sessionLockPrefix + sessions[index], { ifAvailable: true }, (lock) => {
        entered = true
        return lock ? removeWithLocks(index + 1) : false
      })
    } catch (error) {
      if (entered) throw error
      return false
    }
  }

  return removeWithLocks(0)
}

export function createIndexedDbDraftStore(): DraftStore {
  return {
    async put(record) { await withRecoveryStore('tab-drafts', 'readwrite', (store) => store.put(record)) },
    async remove(draftId) { await withRecoveryStore('tab-drafts', 'readwrite', (store) => store.delete(draftId)) },
    list: () => withRecoveryStore('tab-drafts', 'readonly', (store) => store.getAll()),
    async heartbeat(windowSessionId, heartbeatAt) {
      await withRecoveryStore('sessions', 'readwrite', (store) => store.put({ windowSessionId, heartbeatAt }))
    },
    async liveSessions(now, maxAgeMs) {
      const sessions = await withRecoveryStore('sessions', 'readonly', (store) => store.getAll())
      return recentSessions(sessions, now, maxAgeMs)
    },
    heldSessionLocks,
    removeRecoverableDrafts,
  }
}

export function createMemoryDraftStore(): DraftStore {
  const drafts = new Map<string, DraftRecord>()
  const sessions = new Map<string, SessionRecord>()
  return {
    async put(record) { drafts.set(record.draftId, structuredClone(record)) },
    async remove(draftId) { drafts.delete(draftId) },
    async list() { return structuredClone([...drafts.values()]) },
    async heartbeat(windowSessionId, heartbeatAt) { sessions.set(windowSessionId, { windowSessionId, heartbeatAt }) },
    async liveSessions(now, maxAgeMs) { return recentSessions(sessions.values(), now, maxAgeMs) },
    async heldSessionLocks() { return null },
    async removeRecoverableDrafts(records, alsoCheck = []) {
      if (!records.every(canRetireDraft) ||
        ![...records, ...alsoCheck].every((record) => sameDraftVersion(record, drafts.get(record.draftId)))) return false
      for (const { draftId } of records) drafts.delete(draftId)
      return true
    },
  }
}

let rendererSessionId: string | undefined

export function getRendererSessionId(): string {
  return rendererSessionId ??= crypto.randomUUID()
}

let rendererSessionLock: { held: boolean } | undefined

export function protectRecoverySession(onError: (error: unknown) => void): void {
  if (rendererSessionLock) return
  const state = { held: false }
  rendererSessionLock = state
  const report = (error: unknown) => {
    state.held = false
    onError(error)
  }
  try {
    void navigator.locks?.request(sessionLockPrefix + getRendererSessionId(), { mode: 'exclusive' }, (lock) => {
      if (!lock) return
      state.held = true
      // The browser releases this lock when the renderer exits. Starting or stopping
      // autosave must not create a gap, even during an IndexedDB write or recovery.
      return new Promise<void>(() => undefined)
    }).catch(report)
  } catch (error) {
    report(error)
  }
}

/** Stamp the current renderer's lock at each write, never the lock of a copied source. */
export async function writeRendererDraft(store: Pick<DraftStore, 'put'>, record: DraftRecord): Promise<void> {
  const lockedSessionId = rendererSessionLock?.held && rendererSessionId === record.windowSessionId
    ? record.windowSessionId : null
  await store.put({ ...record, lockedSessionId })
  void finishRetainedDraftHandoff(record.draftId, record.revision)
}

async function captureDraft(store: Pick<DraftStore, 'put' | 'remove'>, windowSessionId: string, now: () => number, beforeTabSwitch = false): Promise<CaptureResult> {
  const { activeTabId, boundEditorTabId, draftId, revision, history, dirty } = documentStore
  const editor = editorService.get()
  if (!editor || activeTabId !== boundEditorTabId) return 'skipped'
  if (documentStore.busy && !beforeTabSwitch) return 'busy'
  if (!dirty) {
    await store.remove(draftId)
    return 'removed'
  }

  const { ket, presentation } = await editorService.getCanvasSnapshot('document')
  if (activeTabId !== documentStore.activeTabId || draftId !== documentStore.draftId ||
    revision !== documentStore.revision || history !== documentStore.history || !documentStore.dirty ||
    editor !== editorService.get() || documentStore.boundEditorTabId !== activeTabId) return 'skipped'

  const { documentName, documentId, created, documentRef, filePath, recoverySource, documentStyle, pluginData } = documentStore
  await store.put({
    version: 1,
    draftId,
    windowSessionId,
    savedAt: new Date(now()).toISOString(),
    revision,
    documentName,
    documentId,
    created,
    source: documentRef ?? (filePath ? pathReference(filePath) : null),
    recoverySource,
    ket,
    styling: presentation.overrides,
    highlights: presentation.highlights,
    brackets: presentation.brackets,
    plates: presentation.plates,
    equipment: presentation.equipment ?? [],
    style: documentStyle,
    pluginData,
  })
  return 'saved'
}

export async function retainActiveDraft(): Promise<boolean> {
  const result = await captureDraft({
    put: keepRetainedDraft,
    remove: async () => undefined,
  }, getRendererSessionId(), Date.now, true)
  return result === 'saved'
}

/** 保存活动标签的草稿；未修改时删除对应草稿。 */
export function captureActiveDraft(store: DraftStore): Promise<CaptureResult> {
  protectRecoverySession((error) => documentStore.errorHandler(String(error)))
  return captureDraft({
    put: async (record) => {
      try {
        await writeRendererDraft(store, record)
        if (markDraftSaveSuccess(record.draftId, record.revision)) emit()
      } catch (error) {
        if (markDraftSaveFailure(record.draftId, record.revision)) emit()
        acknowledgeDraftWriteFailure(error)
        throw error
      }
    },
    remove: (id) => store.remove(id),
  },
    getRendererSessionId(), Date.now)
}

export interface AutosaveOptions {
  store: DraftStore
  idleMs?: number
  maxWaitMs?: number
  now?: () => number
}

export function startAutosave({ store, idleMs = 5000, maxWaitMs = 60_000, now = Date.now }: AutosaveOptions) {
  const windowSessionId = getRendererSessionId()
  let idle: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let draftRetry: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let discarding = false
  let pending = Promise.resolve()
  const pendingDrafts = new Map<string, DraftRecord>()
  let previous: { draftId: string; activeTabId: string; revision: number; dirty: boolean } | undefined

  function clearTimers(): void {
    clearTimeout(idle)
    clearTimeout(deadline)
    clearTimeout(retry)
    idle = deadline = retry = undefined
  }

  function report(error: unknown): void {
    // 实际写入失败已由对应标签的持久提示接管，不再占用只显示最新一条的通用 Toast。
    if (isAcknowledgedDraftWriteFailure(error)) return
    if (!stopped) documentStore.errorHandler(String(error))
  }

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation)
    pending = result.then(() => undefined, () => undefined)
    return result
  }

  async function retryPendingDrafts(exceptDraftId?: string): Promise<boolean> {
    let saved = false
    for (const [id, record] of pendingDrafts) {
      if (stopped || discarding) break
      if (id === exceptDraftId) continue
      try {
        await writeRendererDraft(store, record)
        if (markDraftSaveSuccess(record.draftId, record.revision)) emit()
        pendingDrafts.delete(id)
        saved = true
      } catch (error) {
        // Preserve the captured revision until storage recovers. Do not re-read the active canvas.
        if (markDraftSaveFailure(record.draftId, record.revision)) emit()
        acknowledgeDraftWriteFailure(error)
      }
    }
    scheduleDraftRetry()
    return saved
  }

  function scheduleDraftRetry(): void {
    if (stopped || discarding || draftRetry !== undefined || pendingDrafts.size === 0) return
    draftRetry = setTimeout(() => {
      draftRetry = undefined
      void enqueue(retryPendingDrafts).catch(report)
    }, 1000)
  }

  const captureStore: Pick<DraftStore, 'put' | 'remove'> = {
    async put(record) {
      const snapshot = structuredClone(record)
      pendingDrafts.set(snapshot.draftId, snapshot)
      try {
        await writeRendererDraft(store, snapshot)
        if (markDraftSaveSuccess(snapshot.draftId, snapshot.revision)) emit()
        pendingDrafts.delete(snapshot.draftId)
      } catch (error) {
        if (markDraftSaveFailure(snapshot.draftId, snapshot.revision)) emit()
        acknowledgeDraftWriteFailure(error)
        scheduleDraftRetry()
        throw error
      }
    },
    remove(draftId) {
      pendingDrafts.delete(draftId)
      return store.remove(draftId)
    },
  }

  function flush(reason?: 'tab-switch'): Promise<void> {
    clearTimers()
    return enqueue(async () => {
      if (stopped || discarding) return
      // A tab operation already owns busy. Its source canvas is still bound here.
      const result = await captureDraft(captureStore, windowSessionId, now, reason === 'tab-switch')
      if (result === 'busy' && !stopped && !discarding) {
        clearTimeout(retry)
        retry = setTimeout(scheduleFlush, 1000)
      }
    })
  }

  function checkpoint(): Promise<CheckpointResult> {
    clearTimers()
    return enqueue(async () => {
      const { dirty, activeTabId, draftId, revision, history } = documentStore
      if (stopped || discarding) return dirty || pendingDrafts.size ? 'pending' : 'nothing'

      let savedActive = false
      let savedPending = false
      try {
        if (dirty) savedActive = await captureDraft(captureStore, windowSessionId, now) === 'saved'
      } finally {
        savedPending = await retryPendingDrafts(dirty ? draftId : undefined)
      }
      if (pendingDrafts.size || (dirty && !savedActive)) return 'pending'
      if (documentStore.dirty && (!savedActive || activeTabId !== documentStore.activeTabId ||
        draftId !== documentStore.draftId || revision !== documentStore.revision ||
        history !== documentStore.history || activeTabId !== documentStore.boundEditorTabId)) return 'pending'
      return savedActive || savedPending ? 'saved' : 'nothing'
    })
  }

  function resume(): void {
    if (stopped || discarding) return
    clearTimeout(draftRetry)
    draftRetry = undefined
    scheduleDraftRetry()
    if (documentStore.dirty) scheduleFlush()
  }

  function queueRemoveDraft(draftId: string, revision = documentStore.revision): Promise<void> {
    pendingDrafts.delete(draftId)
    if (retireDraftSaveNotice(draftId, revision)) emit()
    return enqueue(() => removeDraft(store, draftId))
  }

  function scheduleFlush(): void {
    void flush().catch(report)
  }

  function observeDocument(): void {
    if (discarding) return
    const { draftId, activeTabId, revision, dirty } = documentStore
    const existing = previous
    previous = { draftId, activeTabId, revision, dirty }
    if (!dirty) {
      if (existing?.dirty && existing.draftId === draftId) {
        clearTimers()
        void queueRemoveDraft(draftId, documentStore.revision).catch(report)
      }
      return
    }
    if (existing?.dirty && existing.draftId === draftId && existing.activeTabId === activeTabId && existing.revision === revision) return
    clearTimeout(idle)
    idle = setTimeout(scheduleFlush, idleMs)
    deadline ??= setTimeout(scheduleFlush, maxWaitMs)
  }

  function onVisibilityChange(): void {
    if (document.hidden) scheduleFlush()
  }

  function heartbeat(): void {
    void store.heartbeat(windowSessionId, now()).catch(report)
  }

  // Use the same listeners as documentService.subscribe without importing the tab controller.
  documentStore.listeners.add(observeDocument)
  observeDocument()
  window.addEventListener('blur', scheduleFlush)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', scheduleFlush)
  protectRecoverySession(report)
  heartbeat()
  const heartbeatTimer = setInterval(heartbeat, 10_000)

  return {
    windowSessionId,
    flush,
    checkpoint,
    resume,
    removeDraft: queueRemoveDraft,
    removeSessionDrafts() {
      discarding = true
      clearTimers()
      clearTimeout(draftRetry)
      draftRetry = undefined
      return enqueue(async () => {
        await removeSessionDrafts(store, windowSessionId)
        pendingDrafts.clear()
        resetDraftSaveNotices()
        emit()
      }).catch((error: unknown) => {
        discarding = false
        scheduleDraftRetry()
        throw error
      })
    },
    stop() {
      stopped = true
      clearTimers()
      clearTimeout(draftRetry)
      pendingDrafts.clear()
      clearInterval(heartbeatTimer)
      documentStore.listeners.delete(observeDocument)
      window.removeEventListener('blur', scheduleFlush)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', scheduleFlush)
    },
  }
}

let activeAutosave: ReturnType<typeof startAutosave> | null = null

export function setActiveAutosave(instance: ReturnType<typeof startAutosave> | null): void {
  activeAutosave = instance
}

export function getActiveAutosave(): ReturnType<typeof startAutosave> | null {
  return activeAutosave
}

export async function removeSessionDrafts(store: DraftStore, windowSessionId: string): Promise<void> {
  const drafts = await store.list()
  await Promise.all(drafts.filter((draft) => draft.windowSessionId === windowSessionId).map((draft) => store.remove(draft.draftId)))
}

export function removeDraft(store: DraftStore, draftId: string): Promise<void> {
  return store.remove(draftId)
}
