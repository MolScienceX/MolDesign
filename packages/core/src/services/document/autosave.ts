import type { DocumentStyle } from '../../../../../shared/preferences'
import type { ColorOverrideMap, HighlightData } from '../../ketcher/editorAdapter'
import { editorService } from '../../ketcher/editorService'
import { pathReference, type DocumentReference } from '../../platform/documents'
import { documentStore } from './documentStore'
import type { BracketObject, EquipmentObject, PlateObject } from './graphics'
import type { MoldPluginData } from './mold/pluginData'

export interface DraftRecord {
  version: 1
  draftId: string
  windowSessionId: string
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
}

type StoreName = 'drafts' | 'tab-drafts' | 'sessions'
type SessionRecord = { windowSessionId: string; heartbeatAt: number }
type CaptureResult = 'saved' | 'removed' | 'busy' | 'skipped'
const sessionLockPrefix = 'moldesign:autosave:'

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
      const recent = recentSessions(sessions, now, maxAgeMs)
      if (!navigator.locks) return recent
      // Heartbeats survive a crash or reload. A browser-held lock does not.
      const { held } = await navigator.locks.query()
      const names = new Set(held?.map(({ name }) => name))
      return new Set([...recent].filter((id) => names.has(sessionLockPrefix + id)))
    },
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
  }
}

let rendererSessionId: string | undefined

export function getRendererSessionId(): string {
  return rendererSessionId ??= crypto.randomUUID()
}

function holdSessionLock(windowSessionId: string, onError: (error: unknown) => void): () => void {
  const locks = navigator.locks
  if (!locks) return () => undefined
  const controller = new AbortController()
  let release: (() => void) | undefined
  void locks.request(sessionLockPrefix + windowSessionId, { signal: controller.signal }, () =>
    new Promise<void>((resolve) => { release = resolve }),
  ).catch((error: unknown) => {
    if (!controller.signal.aborted) onError(error)
  })
  return () => {
    if (release) release()
    else controller.abort()
  }
}

async function captureDraft(store: DraftStore, windowSessionId: string, now: () => number, beforeTabSwitch = false): Promise<CaptureResult> {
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

/** 保存活动标签的草稿；未修改时删除对应草稿。 */
export function captureActiveDraft(store: DraftStore): Promise<CaptureResult> {
  return captureDraft(store, getRendererSessionId(), Date.now)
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
  let stopped = false
  let discarding = false
  let pending = Promise.resolve()
  let previous: { draftId: string; activeTabId: string; revision: number; dirty: boolean } | undefined

  function clearTimers(): void {
    clearTimeout(idle)
    clearTimeout(deadline)
    clearTimeout(retry)
    idle = deadline = retry = undefined
  }

  function report(error: unknown): void {
    if (!stopped) documentStore.errorHandler(String(error))
  }

  function enqueue(operation: () => Promise<void>): Promise<void> {
    const result = pending.then(operation)
    pending = result.catch(() => undefined)
    return result
  }

  function flush(reason?: 'tab-switch'): Promise<void> {
    clearTimers()
    return enqueue(async () => {
      if (stopped || discarding) return
      // A tab operation already owns busy. Its source canvas is still bound here.
      const result = await captureDraft(store, windowSessionId, now, reason === 'tab-switch')
      if (result === 'busy' && !stopped && !discarding) {
        clearTimeout(retry)
        retry = setTimeout(scheduleFlush, 1000)
      }
    })
  }

  function queueRemoveDraft(draftId: string): Promise<void> {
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
        void queueRemoveDraft(draftId).catch(report)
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
  const releaseSessionLock = holdSessionLock(windowSessionId, report)
  heartbeat()
  const heartbeatTimer = setInterval(heartbeat, 10_000)

  return {
    windowSessionId,
    flush,
    removeDraft: queueRemoveDraft,
    removeSessionDrafts() {
      discarding = true
      clearTimers()
      return enqueue(() => removeSessionDrafts(store, windowSessionId)).catch((error: unknown) => {
        discarding = false
        throw error
      })
    },
    stop() {
      stopped = true
      clearTimers()
      clearInterval(heartbeatTimer)
      releaseSessionLock()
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
