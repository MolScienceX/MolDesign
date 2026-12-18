import { useRef } from 'react'
import { KetcherEditor, type StandaloneStructServiceProvider } from '../../ketcher'
import type { editorService } from '../../ketcher/editorService'
import { desktopButtons } from '../../ketcher/editorCompatibility'
import type { BracketObject, EquipmentObject, PlateObject } from '../../services/document/graphics'
import { useExperimentalMarquee } from '../../hooks/useExperimentalMarquee'
import { BracketLayer } from '../canvas/BracketLayer'
import { PlateLayer } from '../canvas/PlateLayer'
import { EquipmentLayer } from '../canvas/EquipmentLayer'

interface EditorTabProps {
  id: string
  active: boolean
  provider: StandaloneStructServiceProvider
  brackets: BracketObject[]
  plates: PlateObject[]
  equipment: EquipmentObject[]
  activeToolId: string
  containerRef: (element: HTMLDivElement | null) => void
  onInit: (id: string, ketcher: Parameters<typeof editorService.init>[0], container: HTMLElement) => void
  onError: (message: string) => void
}

export function EditorTab({ id, active, provider, brackets, plates, equipment, activeToolId, containerRef, onInit, onError }: EditorTabProps) {
  useExperimentalMarquee(active && activeToolId === 'select:rectangle')
  const container = useRef<HTMLDivElement | null>(null)
  return (
    <div className={`editor-tab-content ${active ? 'active' : ''}`} data-tab-id={id}>
      <div className="editor-canvas-host" ref={(element) => {
        container.current = element
        containerRef(element)
      }}>
        <KetcherEditor
          staticResourcesUrl="./"
          structServiceProvider={provider}
          disableMacromoleculesEditor
          buttons={desktopButtons}
          onInit={(ketcher) => {
            if (container.current) onInit(id, ketcher, container.current)
          }}
          errorHandler={onError}
        />
        {active && <BracketLayer key={activeToolId} brackets={brackets} activeToolId={activeToolId} />}
        {active && <PlateLayer key={`plates-${activeToolId}`} plates={plates} activeToolId={activeToolId} />}
        {active && <EquipmentLayer key={`equipment-${activeToolId}`} equipment={equipment} activeToolId={activeToolId} />}
      </div>
    </div>
  )
}
