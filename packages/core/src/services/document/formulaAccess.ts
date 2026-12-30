import { watchSelectedMolecule } from '../../ketcher/sessionChemistry'
import type { FormulaGrant } from '../check/formulaRegistry'
import { documentService } from './documentService'
import { documentStore as store } from './documentStore'

let sequence = 0

// The host issues a fresh grant for one local request. No caller-supplied IDs or KET.
export function authorizeSelectedFormula(permission: AbortSignal): FormulaGrant | null {
  const { activeTabId: tabId, draftId: documentId, revision } = store
  const session = store.editorSessions.get(tabId)
  if (!session || permission.aborted) return null
  const sessionRevision = session.revision
  const valid = () => !permission.aborted && !store.busy && store.boundEditorTabId === tabId
    && store.activeTabId === tabId && store.draftId === documentId && store.revision === revision
    && store.editorSessions.get(tabId) === session && session.status === 'active'
    && !session.abort.signal.aborted && session.revision === sessionRevision
  return watchSelectedMolecule(session, {
    tabId, documentId, revision, selectionRevision: ++sequence,
  }, permission, valid, listener => documentService.subscribe(listener))
}
