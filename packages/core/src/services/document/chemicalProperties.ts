import {
  createChemicalPropertiesRequest,
  type ChemicalPropertiesContext,
  type ChemicalPropertiesState,
} from '../../ketcher/chemicalPropertiesRequest'
import { documentService } from './documentService'
import { documentStore } from './documentStore'

export function connectPropertiesWindow(onState: (state: ChemicalPropertiesState) => void) {
  const readCurrent = (): ChemicalPropertiesContext | null => {
    const tabId = documentStore.activeTabId
    const session = documentStore.editorSessions.get(tabId)
    if (documentStore.busy || documentStore.boundEditorTabId !== tabId
      || !session || session.status !== 'active' || session.abort.signal.aborted) return null

    return {
      tabId,
      documentId: documentStore.draftId,
      revision: documentStore.revision,
      session,
      signal: session.abort.signal,
      ketcher: session.adapter.ketcher,
    }
  }

  return createChemicalPropertiesRequest({
    readCurrent,
    subscribeInvalidation(listener) {
      let previous = readCurrent()
      return documentService.subscribe(() => {
        const next = readCurrent()
        const changed = previous?.tabId !== next?.tabId || previous?.documentId !== next?.documentId
          || previous?.revision !== next?.revision || previous?.session !== next?.session
          || previous?.signal !== next?.signal || previous?.ketcher !== next?.ketcher
        // Record every transition before notifying, including valid ↔ null and A → B → A.
        previous = next
        if (changed) listener()
      })
    },
    onState,
  })
}
