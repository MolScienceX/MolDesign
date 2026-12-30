import type { ChemicalPropertiesState } from '../../ketcher/chemicalPropertiesRequest'
import { connectSessionProperties } from '../../ketcher/sessionChemistry'
import { documentService } from './documentService'
import { documentStore } from './documentStore'

export function connectPropertiesWindow(onState: (state: ChemicalPropertiesState) => void) {
  return connectSessionProperties(() => {
    const tabId = documentStore.activeTabId
    const session = documentStore.editorSessions.get(tabId)
    if (documentStore.busy || documentStore.boundEditorTabId !== tabId
      || !session || session.status !== 'active' || session.abort.signal.aborted) return null

    return {
      tabId,
      documentId: documentStore.draftId,
      revision: documentStore.revision,
      session,
    }
  }, listener => documentService.subscribe(listener), onState)
}
