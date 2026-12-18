import { message } from '../../../../../shared/i18n'
import { editorService } from '../../ketcher/editorService'
import type { PlatformServices } from '../../platform'
import { pathReference, type DocumentReference } from '../../platform/documents'
import { captureActiveDraft, createIndexedDbDraftStore, getActiveAutosave, getRendererSessionId, withRecoveryStore, type DraftRecord, type DraftStore } from './autosave'
import { DocumentHistory } from './documentHistory'
import { applyDocumentPresentation, emptyColorOverrides } from './documentPresentation'
import { documentStore, emit, enqueueCommand, markDirty, reportError, waitForActiveEditor, withSuppressedChanges } from './documentStore'
import { createDocumentTabCore, isPristineActiveTab } from './documentTabs'
import { validatePluginData, type MoldPluginData } from './mold/pluginData'
import { alignFromKet } from './presentationIds'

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

interface RecoveryCandidate {
  record: DraftRecord
  remove(): Promise<unknown>
}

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
    const live = await store.liveSessions(Date.now(), 30_000)
    for (const record of records) {
      if (!live.has(record.windowSessionId)) candidates.push({ record, remove: () => store.remove(record.draftId) })
    }
  } catch (error) {
    reportError(error)
  }

  try {
    const draft = await withRecoveryStore<LegacyDraft | undefined>('drafts', 'readonly', (store) => store.get(slot))
    if (draft) {
      candidates.push({
        record: legacyRecord('legacy-active', draft),
        remove: () => withRecoveryStore<LegacyDraft | undefined>('drafts', 'readwrite', (store) => {
          const request = store.get(slot)
          request.onsuccess = () => { if (request.result?.token === draft.token) store.delete(slot) }
          return request
        }),
      })
    }
  } catch (error) {
    reportError(error)
  }

  try {
    const raw = localStorage.getItem(legacyKey)
    if (raw) {
      candidates.push({
        record: legacyRecord('legacy-local', JSON.parse(raw)),
        async remove() { if (localStorage.getItem(legacyKey) === raw) localStorage.removeItem(legacyKey) },
      })
    }
  } catch (error) {
    reportError(error)
  }
  return candidates.sort((a, b) => b.record.savedAt.localeCompare(a.record.savedAt))
}

function restoreDraft(store: DraftStore, { record, remove }: RecoveryCandidate): Promise<boolean> {
  return enqueueCommand(async () => {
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
    const preserveCoordinates = hasPresentation && record.ket.trimStart().startsWith('{')
    await withSuppressedChanges(() => preserveCoordinates
      ? editorService.setMolecule(record.ket, { preserveCanvasPosition: true })
      : editorService.setMolecule(record.ket))
    editorService.clearHistory()
    const aligned = hasPresentation
      ? alignFromKet(record.ket, editor.editor.struct(), { overrides: record.styling, highlights: record.highlights })
      : { overrides: emptyColorOverrides(), highlights: [], dropped: 0 }
    documentStore.documentId = record.documentId
    documentStore.created = record.created
    documentStore.pluginData = record.pluginData
    documentStore.documentStyle = record.style
    documentStore.bracketObjects = record.brackets
    documentStore.plateObjects = record.plates ?? []
    documentStore.equipmentObjects = record.equipment ?? []
    documentStore.documentRef = null
    documentStore.filePath = null
    documentStore.recoverySource = record.source ?? record.recoverySource
    documentStore.documentName = record.documentName.replace(/(?:-恢复副本)?(?:\.mold)?$/i, '-恢复副本.mold')
    documentStore.colorOverrides = aligned.overrides
    documentStore.highlightData = aligned.highlights
    documentStore.history = new DocumentHistory()
    applyDocumentPresentation()
    if (preserveCoordinates) editorService.centerView(true)
    if (aligned.dropped) documentStore.errorHandler(message('recovery.presentationMissing'))
    markDirty()

    // The scheduler starts after the dialog finishes. Protect each restored tab before retiring its old record.
    await store.put({
      ...record,
      draftId: documentStore.draftId,
      windowSessionId: getRendererSessionId(),
      savedAt: new Date().toISOString(),
      revision: documentStore.revision,
      documentName: documentStore.documentName,
      source: null,
      recoverySource: documentStore.recoverySource,
    })
    await remove()
    return true
  })
}

export async function restoreCrashRecovery(store = createIndexedDbDraftStore()): Promise<boolean> {
  let candidates = await collectCandidates(store)
  let recovered = false
  while (candidates.length > 0) {
    const decision = await recoveryService.request(candidates.map(({ record }) => record))
    if (decision.action === 'later') break
    const chosen = new Set(decision.draftIds)
    for (const candidate of candidates) {
      if (!chosen.has(candidate.record.draftId)) continue
      if (decision.action === 'restore') {
        if (await restoreDraft(store, candidate)) recovered = true
      } else {
        try { await candidate.remove() } catch (error) { reportError(error) }
      }
    }
    candidates = candidates.filter(({ record }) => !chosen.has(record.draftId))
  }
  return recovered
}

export async function saveCrashRecovery(): Promise<void> {
  const autosave = getActiveAutosave()
  if (autosave) return autosave.flush()
  const result = await captureActiveDraft(createIndexedDbDraftStore())
  if (result === 'busy' || result === 'skipped') throw new Error(message('recovery.captureUnavailable'))
}

export function bindDocumentLifecycle(lifecycle: PlatformServices['lifecycle']): (() => void) | undefined {
  return lifecycle?.onSuspend(async () => {
    if (documentStore.dirty) await saveCrashRecovery()
  })
}
