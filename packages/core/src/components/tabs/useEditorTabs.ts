import { useEffect, useRef, useState } from 'react'
import { documentService } from '../../services/document/documentService'
import type { DocumentTabInfo } from '../../services/document/documentStore'
import { startEditorLocalization } from '../../ketcher/editorLocalization'

export function useEditorTabs(activeTabId: string, tabs: DocumentTabInfo[]) {
  const [initialTab] = useState(() => documentService.getState().activeTabId)
  const [readyTabs, setReadyTabs] = useState<Set<string>>(() => new Set())
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(() => new Set([initialTab]))
  const localizationCleanups = useRef(new Map<string, () => void>())
  useEffect(() => () => {
    localizationCleanups.current.forEach((cleanup) => cleanup())
  }, [])

  useEffect(() => {
    if (!mountedTabs.has(activeTabId)) {
      setMountedTabs((current) => new Set([...current, activeTabId]))
    }
  }, [activeTabId, mountedTabs])

  useEffect(() => {
    const openIds = new Set(tabs.map((tab) => tab.id))
    setMountedTabs((current) => {
      const retained = [...current].filter((id) => openIds.has(id))
      return retained.length === current.size ? current : new Set(retained)
    })
    setReadyTabs((current) => {
      const retained = [...current].filter((id) => openIds.has(id))
      return retained.length === current.size ? current : new Set(retained)
    })
    localizationCleanups.current.forEach((cleanup, id) => {
      if (!openIds.has(id)) {
        cleanup()
        localizationCleanups.current.delete(id)
      }
    })
  }, [tabs])
  function connectContainer(id: string, element: HTMLElement | null) {
    if (element && !localizationCleanups.current.has(id)) {
      localizationCleanups.current.set(id, startEditorLocalization(element))
    }
  }
  return { initialTab, readyTabs, setReadyTabs, mountedTabs, connectContainer }
}
