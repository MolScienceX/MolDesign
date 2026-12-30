import { message } from '../../../../../shared/i18n'
import { editorService } from '../../ketcher/editorService'
import type { PlatformServices } from '../../platform'
import { pathReference, type DocumentReference } from '../../platform/documents'
import { canRetireDraft, captureActiveDraft, createIndexedDbDraftStore, getActiveAutosave, getRendererSessionId, protectRecoverySession, sameDraftVersion, withRecoveryStore, writeRendererDraft, type DraftRecord, type DraftStore } from './autosave'
import { emptyColorOverrides, loadDocumentPresentation } from './documentPresentation'
import { documentStore, emit, enqueueCommand, markDirty, reportError, waitForActiveEditor, withSuppressedChanges } from './documentStore'
import { createDocumentTabCore, isPristineActiveTab } from './documentTabs'
import { validatePluginData, type MoldPluginData } from './mold/pluginData'
import { alignFromKet } from './presentationIds'
import { readRetainedDraft, trackRetainedDraft, type RetainedDraftRef } from './retainedDrafts'

const legacyKey = 'moldesign:crash-recovery'
const slot = 'active'

interface LegacyDraft {
  token: string
  ket: string
  documentId: string | null
  created: string | null
  name: string
  recoverySource: DocumentReference | string | null
  pluginData: readonly MoldPluginData[]
}

type RecoveryCandidate =
  | { kind: 'tab'; record: DraftRecord; canDelete: boolean }
  | { kind: 'legacy'; record: DraftRecord; version: string; remove(): Promise<boolean> }

export type RecoveryDecision =
  | { action: 'restore' | 'discard'; draftIds: readonly string[] }
  | { action: 'later' }

let pending: { records: readonly DraftRecord[]; resolve: (decision: RecoveryDecision) => void } | null = null
const listeners = new Set<() => void>()

export const recoveryService = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot() { return pending?.records ?? null },
  request(records: readonly DraftRecord[]): Promise<RecoveryDecision> {
    return new Promise((resolve) => {
      pending?.resolve({ action: 'later' })
      pending = { records, resolve }
      listeners.forEach((listener) => listener())
    })
  },
  resolve(decision: RecoveryDecision): void {
    const request = pending
    if (!request) return
    pending = null
    request.resolve(decision)
    listeners.forEach((listener) => listener())
  },
}

function legacyRecord(draftId: 'legacy-active' | 'legacy-local', draft: Partial<LegacyDraft>): DraftRecord {
  if (typeof draft.ket !== 'string' || !draft.ket) throw new Error(message('recovery.invalidDraft'))
  const source = draft.recoverySource ?? null
  return {
    version: 1, draftId, windowSessionId: '', savedAt: '', revision: 0,
    documentName: draft.name ?? documentStore.documentName,
    documentId: draft.documentId ?? null, created: draft.created ?? null,
    source: typeof source === 'string' ? pathReference(source) : source,
    recoverySource: source, ket: draft.ket,
    styling: emptyColorOverrides(), highlights: [], brackets: [],
    style: { showStereoFlags: false }, pluginData: draft.pluginData ?? [],
  }
}

async function collectCandidates(store: DraftStore): Promise<RecoveryCandidate[]> {
  const candidates: RecoveryCandidate[] = []
  try {
    const records = await store.list()
    const held = await store.heldSessionLocks()
    const live = held ?? await store.liveSessions(Date.now(), 30_000)
    const currentSession = getRendererSessionId()
    for (const record of records) {
      if (record.windowSessionId !== currentSession && !live.has(record.windowSessionId)) {
        candidates.push({ kind: 'tab', record, canDelete: held !== null && canRetireDraft(record) })
      }
    }
  } catch (error) {
    reportError(error)
  }

  try {
    const draft = await withRecoveryStore<LegacyDraft | undefined>('drafts', 'readonly', (store) => store.get(slot))
    if (draft) {
      const version = JSON.stringify(draft)
      candidates.push({
        kind: 'legacy',
        record: legacyRecord('legacy-active', draft),
        version,
        async remove() {
          let removed = false
          await withRecoveryStore<LegacyDraft | undefined>('drafts', 'readwrite', (store) => {
            const request = store.get(slot)
            request.onsuccess = () => {
              if (request.result?.token !== draft.token || JSON.stringify(request.result) !== version) return
              store.delete(slot)
              removed = true
            }
            return request
          })
          return removed
        },
      })
    }
  } catch (error) {
    reportError(error)
  }

  try {
    const raw = localStorage.getItem(legacyKey)
    if (raw) {
      candidates.push({
        kind: 'legacy',
        record: legacyRecord('legacy-local', JSON.parse(raw)),
        version: raw,
        async remove() {
          if (localStorage.getItem(legacyKey) !== raw) return false
          localStorage.removeItem(legacyKey)
          return true
        },
      })
    }
  } catch (error) {
    reportError(error)
  }
  return candidates.sort((a, b) => b.record.savedAt.localeCompare(a.record.savedAt))
}

async function loadDraftInWorkspace(record: DraftRecord, retained = false): Promise<boolean> {
  validatePluginData(record.pluginData)
  if (!isPristineActiveTab()) {
    const id = await createDocumentTabCore()
    if (!id) return false
    emit()
    await waitForActiveEditor(id)
  }

  const editor = editorService.get()
  if (!editor) return false
  const hasPresentation = Object.keys(record.styling.atoms).length > 0 || Object.keys(record.styling.bonds).length > 0 ||
    Object.keys(record.styling.atomLabels ?? {}).length > 0 || Object.keys(record.styling.bondWidths ?? {}).length > 0 || record.highlights.length > 0
  const hasGraphics = record.brackets.length || record.plates?.length || record.equipment?.length
  const preserveCoordinates = (hasPresentation || (retained && Boolean(hasGraphics))) && record.ket.trimStart().startsWith('{')
  await withSuppressedChanges(() => preserveCoordinates
    ? editorService.setMolecule(record.ket, { preserveCanvasPosition: true })
    : editorService.setMolecule(record.ket))
  if (retained) {
    await withSuppressedChanges(async () => editorService.restoreParagraphFormatsFromKet?.(record.ket))
  }
  editorService.clearHistory()
  const aligned = hasPresentation
    ? alignFromKet(record.ket, editor.editor.struct(), { overrides: record.styling, highlights: record.highlights })
    : { overrides: emptyColorOverrides(), highlights: [], dropped: 0 }
  documentStore.documentId = record.documentId
  documentStore.created = record.created
  documentStore.documentRef = null
  documentStore.filePath = null
  documentStore.recoverySource = record.source ?? record.recoverySource
  documentStore.documentName = retained
    ? record.documentName
    : record.documentName.replace(/(?:-恢复副本)?(?:\.mold)?$/i, '-恢复副本.mold')
  loadDocumentPresentation(record, aligned)
  if (preserveCoordinates) editorService.centerView(true)
  if (aligned.dropped) documentStore.errorHandler(message('recovery.presentationMissing'))
  markDirty()
  return true
}

function restoreDraft(store: DraftStore, record: DraftRecord): Promise<boolean> {
  return enqueueCommand(async () => {
    if (!await loadDraftInWorkspace(record)) return false
    // The scheduler starts after the dialog finishes. Protect each restored tab before retiring its old record.
    await writeRendererDraft(store, {
      ...record,
      draftId: documentStore.draftId,
      windowSessionId: getRendererSessionId(),
      savedAt: new Date().toISOString(),
      revision: documentStore.revision,
      documentName: documentStore.documentName,
      source: null,
      recoverySource: documentStore.recoverySource,
    })
    return true
  })
}

export function openRetainedDraft(expected: RetainedDraftRef): Promise<boolean> {
  return enqueueCommand(async () => {
    const record = await readRetainedDraft(expected)
    if (!record || !await loadDraftInWorkspace(record.draft, true)) return false
    trackRetainedDraft(documentStore.draftId, expected, documentStore.revision)
    return true
  }, message('retained.openFailed'))
}

function candidateMatches(expected: RecoveryCandidate, actual: RecoveryCandidate | undefined): boolean {
  if (expected.kind === 'legacy') return actual?.kind === 'legacy' && expected.version === actual.version
  return actual?.kind === 'tab' && expected.canDelete === actual.canDelete && sameDraftVersion(expected.record, actual.record)
}

function selectionMatches(selected: readonly RecoveryCandidate[], current: readonly RecoveryCandidate[]): boolean {
  const byId = new Map(current.map((candidate) => [candidate.record.draftId, candidate]))
  return selected.every((candidate) => candidateMatches(candidate, byId.get(candidate.record.draftId)))
}

async function discardCandidates(store: DraftStore, selected: readonly RecoveryCandidate[]): Promise<void> {
  const tabDrafts = selected.filter((candidate) => candidate.kind === 'tab')
  const recoverable = tabDrafts.filter(({ canDelete }) => canDelete).map(({ record }) => record)
  // A changed copy-only draft also invalidates the batch that the user saw.
  const copyOnly = tabDrafts.filter(({ canDelete }) => !canDelete).map(({ record }) => record)
  if (!await store.removeRecoverableDrafts(recoverable, copyOnly)) return
  for (const candidate of selected) {
    if (candidate.kind === 'legacy' && !await candidate.remove()) return
  }
}

export async function restoreCrashRecovery(store = createIndexedDbDraftStore()): Promise<boolean> {
  protectRecoverySession(reportError)
  let candidates = await collectCandidates(store)
  let recovered = false
  const copied = new Map<string, RecoveryCandidate>()
  while (candidates.length > 0) {
    const decision = await recoveryService.request(candidates.map(({ record }) => record))
    if (decision.action === 'later') break
    const chosen = new Set(decision.draftIds)
    const selected = candidates.filter(({ record }) => chosen.has(record.draftId))
    if (!selected.length) break
    candidates = await collectCandidates(store)
    try {
      if (selectionMatches(selected, candidates)) {
        if (decision.action === 'discard') {
          await discardCandidates(store, selected)
        } else {
          for (const [index, candidate] of selected.entries()) {
            const remaining = selected.slice(index + 1)
            if (index > 0 && !selectionMatches([candidate, ...remaining], await collectCandidates(store))) break
            if (!await restoreDraft(store, candidate.record)) break
            recovered = true
            if (candidate.kind === 'legacy') {
              if (!await candidate.remove()) break
            } else if (candidate.canDelete) {
              const alsoCheck = remaining.flatMap((item) => item.kind === 'tab' ? [item.record] : [])
              if (!await store.removeRecoverableDrafts([candidate.record], alsoCheck)) break
            } else {
              copied.set(candidate.record.draftId, candidate)
              if (!selectionMatches([candidate], await collectCandidates(store))) break
            }
          }
        }
        candidates = await collectCandidates(store)
      }
    } catch (error) {
      reportError(error)
      candidates = await collectCandidates(store)
    }
    candidates = candidates.filter((candidate) => {
      const copy = copied.get(candidate.record.draftId)
      return !copy || !candidateMatches(copy, candidate)
    })
  }
  return recovered
}

export async function saveCrashRecovery(): Promise<void> {
  const autosave = getActiveAutosave()
  if (autosave) {
    if (await autosave.checkpoint() === 'pending') throw new Error(message('recovery.captureUnavailable'))
    return
  }
  const result = await captureActiveDraft(createIndexedDbDraftStore())
  if (result === 'busy' || result === 'skipped') throw new Error(message('recovery.captureUnavailable'))
}

export function bindDocumentLifecycle(lifecycle: PlatformServices['lifecycle']): (() => void) | undefined {
  if (!lifecycle) return
  const offSuspend = lifecycle.onSuspend(async () => {
    if (getActiveAutosave() || documentStore.dirty) await saveCrashRecovery()
  })
  const offResume = lifecycle.onResume(() => getActiveAutosave()?.resume())
  return () => {
    offSuspend()
    offResume()
  }
}
