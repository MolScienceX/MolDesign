import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import { editorService } from '../../ketcher/editorService'
import { documentService } from '../../services/document/documentService'
import { documentStore } from '../../services/document/documentStore'
import { NEW_EQUIPMENT_SCALE, PLATE_ASPECT_PRESETS, type PlateDragGeometry, type EquipmentKind } from '../../services/document/graphics'
import { EquipmentArtwork } from '../EquipmentArtwork'
import { EQUIPMENT_BY_KIND, EQUIPMENT_CATALOG } from '../../services/document/equipmentCatalog'

type ExperimentalCategory = 'tlc' | 'equipment'

interface ExperimentalDrag {
  pointerId: number
  ownerTabId: string
  x: number
  y: number
  anchorX?: number
  anchorY?: number
  geometry?: PlateDragGeometry
  presetIndex: number
  presetMode: boolean
  armed?: boolean
  equipmentKind?: EquipmentKind
}

const categories: Array<{ id: ExperimentalCategory; labelKey: string; hintKey: string }> = [
  { id: 'tlc', labelKey: 'experimental.tlc', hintKey: 'experimental.tlcHint' },
  { id: 'equipment', labelKey: 'experimental.equipment', hintKey: 'experimental.equipmentHint' },
]

// Crop transparent margins only in the palette. Placement still uses the entire asset viewBox.
const thumbnailBoxes: Partial<Record<EquipmentKind, string>> = {
  'round-bottom-flask': '41 67 158 234',
  'three-neck-flask': '31 42 208 266',
  'distillation-head': '104 19 164 334',
  'condenser': '22 12 296 116',
}

function EquipmentThumbnail({ kind }: { kind: EquipmentKind }) {
  const item = EQUIPMENT_BY_KIND.get(kind)
  if (!item) return null
  const viewBox = thumbnailBoxes[kind] ?? [0, 0, item.viewWidth, item.viewHeight].join(' ')
  return (
    <svg className="experimental-equipment-glyph" viewBox={viewBox} aria-hidden="true">
      <EquipmentArtwork markup={item.sourceMarkup} />
    </svg>
  )
}

export function useExperimentalDrag(onClose: () => void) {
  const [drag, setDrag] = useState<ExperimentalDrag | null>(null)
  const dragRef = useRef<ExperimentalDrag | null>(null)
  const releaseRef = useRef<(() => void) | null>(null)

  const finishDrag = () => {
    releaseRef.current?.()
    releaseRef.current = null
    dragRef.current = null
    setDrag(null)
  }

  const cancelDrag = () => {
    finishDrag()
  }

  const beginDrag = (event: PointerEvent, equipmentKind?: EquipmentKind) => {
    if (dragRef.current) return
    event.preventDefault()
    const ownerTabId = documentStore.activeTabId
    const pointerId = event.pointerId
    const start: ExperimentalDrag = { pointerId, ownerTabId, x: event.clientX, y: event.clientY, equipmentKind, presetIndex: 0, presetMode: false }
    dragRef.current = start
    setDrag(start)

    const inCanvas = (target: EventTarget | null) => {
      const element = target instanceof Element ? target : null
      return Boolean(element?.closest('.canvas-region') || element?.closest('[data-ketcher-editor]'))
    }
    const cyclePreset = (delta: number) => {
      if (!dragRef.current) return
      const count = PLATE_ASPECT_PRESETS.length
      const presetIndex = (dragRef.current.presetIndex + delta + count) % count
      const preset = PLATE_ASPECT_PRESETS[presetIndex]
      const geometry = documentService.plateDragGeometry(
        dragRef.current.x,
        dragRef.current.y,
        dragRef.current.x,
        dragRef.current.y,
        preset,
      )
      const next = { ...dragRef.current, presetIndex, presetMode: true, geometry: geometry ?? undefined }
      dragRef.current = next
      setDrag(next)
    }
    const move = (pointerEvent: PointerEvent) => {
      if (!dragRef.current || pointerEvent.pointerId !== dragRef.current.pointerId) return
      const current = dragRef.current
      const next = { ...current, x: pointerEvent.clientX, y: pointerEvent.clientY }
      if (!equipmentKind && inCanvas(document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY))) {
        if (current.anchorX === undefined || !current.geometry) {
          next.anchorX = pointerEvent.clientX
          next.anchorY = pointerEvent.clientY
          next.presetMode = false
          next.geometry = documentService.plateDragGeometry(
            pointerEvent.clientX,
            pointerEvent.clientY,
            pointerEvent.clientX,
            pointerEvent.clientY,
          ) ?? undefined
        } else {
          next.geometry = documentService.plateDragGeometry(
            current.presetMode ? pointerEvent.clientX : current.anchorX,
            current.presetMode ? pointerEvent.clientY : current.anchorY ?? pointerEvent.clientY,
            pointerEvent.clientX,
            pointerEvent.clientY,
            current.presetMode ? PLATE_ASPECT_PRESETS[current.presetIndex] : undefined,
          ) ?? undefined
        }
      } else {
        next.geometry = undefined
        next.anchorX = undefined
        next.anchorY = undefined
        next.presetMode = false
      }
      dragRef.current = next
      setDrag(next)
    }
    // 画布按下时立即记录起点；从栏内拖入则取第一次进入画布的点。
    move(event)
    const cancel = () => cancelDrag()
    const cancelPointer = (ev: PointerEvent) => { if (ev.pointerId === dragRef.current?.pointerId) cancel() }
    // A click on a tile arms one placement. Until then keep the original drag gesture.
    let placing = false
    const press = (ev: PointerEvent) => {
      if (!dragRef.current?.armed || !ev.isPrimary) return
      if (ev.button !== 0 || !inCanvas(ev.target)) {
        cancel()
        onClose()
        return
      }
      ev.preventDefault()
      ev.stopPropagation()
      placing = true
      dragRef.current.pointerId = ev.pointerId
    }
    const up = (pointerEvent: PointerEvent) => {
      if (!dragRef.current || pointerEvent.pointerId !== dragRef.current.pointerId) return
      const current = dragRef.current
      if (documentStore.activeTabId !== current.ownerTabId) {
        finishDrag()
        return
      }
      const target = document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY)
      if (current.armed) {
        if (!placing) return
        pointerEvent.preventDefault()
        pointerEvent.stopPropagation()
      } else if (current.equipmentKind && target?.closest('.experimental-equipment-tile') &&
        Math.hypot(event.clientX - pointerEvent.clientX, event.clientY - pointerEvent.clientY) < 5) {
        dragRef.current = { ...current, armed: true }
        setDrag(dragRef.current)
        return
      }
      if (inCanvas(target)) {
        const geometry = current.equipmentKind ? null : current.geometry ?? documentService.plateDragGeometry(
          pointerEvent.clientX,
          pointerEvent.clientY,
          pointerEvent.clientX,
          pointerEvent.clientY,
        )
        let added = false
        try {
          if (current.equipmentKind) {
            added = documentService.addEquipmentAtClientPoint(current.equipmentKind, pointerEvent.clientX, pointerEvent.clientY, current.ownerTabId)
          } else if (geometry) {
            added = documentService.addPlateFromGeometry(geometry, current.ownerTabId)
          }
        } catch {
          // 画布未就绪或切换中，本次放置不提交。
        }
        finishDrag()
        if (added) onClose()
      } else {
        finishDrag()
      }
    }
    const keydown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key === 'Escape') {
        keyboardEvent.preventDefault()
        cancel()
        return
      }
      if (equipmentKind) return
      if (keyboardEvent.key === ']' || keyboardEvent.key === 'ArrowRight') {
        keyboardEvent.preventDefault()
        cyclePreset(1)
      }
      if (keyboardEvent.key === '[' || keyboardEvent.key === 'ArrowLeft') {
        keyboardEvent.preventDefault()
        cyclePreset(-1)
      }
    }
    const wheel = (wheelEvent: WheelEvent) => {
      if (!dragRef.current || equipmentKind) return
      wheelEvent.preventDefault()
      cyclePreset(wheelEvent.deltaY > 0 ? 1 : -1)
    }
    const blur = () => cancel()
    const visibility = () => { if (document.visibilityState === 'hidden') cancel() }
    const documentChanged = () => {
      if (dragRef.current && documentStore.activeTabId !== dragRef.current.ownerTabId) cancel()
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancelPointer, true)
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('wheel', wheel, { capture: true, passive: false })
    window.addEventListener('blur', blur)
    document.addEventListener('visibilitychange', visibility)
    documentStore.listeners.add(documentChanged)
    releaseRef.current = () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancelPointer, true)
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('wheel', wheel, true)
      window.removeEventListener('blur', blur)
      document.removeEventListener('visibilitychange', visibility)
      documentStore.listeners.delete(documentChanged)
    }
  }

  useEffect(() => () => finishDrag(), [])

  return { beginDrag, armed: drag?.armed, preview: drag ? <DragPreview drag={drag} /> : null }
}

function DragPreview({ drag }: { drag: ExperimentalDrag }) {
  if (drag.equipmentKind) {
    const item = EQUIPMENT_BY_KIND.get(drag.equipmentKind)
    if (!item) return null
    const scale = editorService.modelToClientScale() * NEW_EQUIPMENT_SCALE
    return (
      <svg className="equipment-drag-ghost" data-testid="equipment-preview" aria-hidden
        viewBox={`0 0 ${item.viewWidth} ${item.viewHeight}`} width={item.modelWidth * scale} height={item.modelHeight * scale}
        style={{ left: drag.x, top: drag.y }}>
        <EquipmentArtwork markup={item.sourceMarkup} />
      </svg>
    )
  }
  const preset = PLATE_ASPECT_PRESETS[drag.presetIndex]
  const geometry = drag.geometry
  const height = geometry?.screenHeight ?? 46
  const width = geometry?.screenWidth ?? Math.max(18, 46 * preset.width / preset.height)
  const left = geometry?.screenLeft ?? drag.x + 12
  const top = geometry?.screenTop ?? drag.y + 12
  const columns = geometry?.columns ?? preset.columns
  const label = geometry
    ? `${geometry.width.toFixed(1)}:${geometry.height.toFixed(1)} · ${columns}${message(columns === 1 ? 'experimental.lane' : 'experimental.lanes')}`
    : `${preset.label} · ${columns}${message(columns === 1 ? 'experimental.lane' : 'experimental.lanes')}`
  return (
    <div
      className="tlc-drag-ghost"
      data-testid="tlc-aspect-preview"
      data-preset={drag.presetMode ? preset.id : 'custom'}
      data-columns={columns}
      data-width={geometry?.width}
      data-height={geometry?.height}
      style={{ left, top, width: Math.max(8, width), height: Math.max(8, height) }}
      aria-hidden
    >
      <div className="tlc-drag-ghost-lines">
        {Array.from({ length: columns }, (_, index) => <span key={index} />)}
      </div>
      <span className="tlc-drag-ghost-label">{label}</span>
    </div>
  )
}

export function ExperimentalTemplatePanel({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const [category, setCategory] = useState<ExperimentalCategory | null>(null)
  const [query, setQuery] = useState('')
  const equipment = EQUIPMENT_CATALOG.filter(item =>
    (message(item.labelKey) + ' ' + item.kind.replaceAll('-', ' ')).toLowerCase().includes(query.trim().toLowerCase()))
  const { beginDrag, armed, preview } = useExperimentalDrag(onClose)

  const start = (event: React.PointerEvent<HTMLButtonElement>, kind?: EquipmentKind) => {
    if (event.button !== 0 || !event.isPrimary) return
    event.currentTarget.focus({ preventScroll: true })
    beginDrag(event.nativeEvent, kind)
  }
  useLayoutEffect(() => {
    const anchor = document.querySelector('.left-tool-panel [data-testid="mold-template-lib"]')?.getBoundingClientRect()
    const panel = panelRef.current?.getBoundingClientRect()
    if (!anchor || !panel) return
    setPosition({
      left: Math.max(8, Math.min(anchor.right + 6, window.innerWidth - panel.width - 8)),
      top: Math.max(8, Math.min(anchor.top, window.innerHeight - panel.height - 8)),
    })
  }, [category, armed])

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as Element
      if (!target.closest('.template-experimental-panel') && !target.closest('[data-testid="mold-template-exp"]')) onClose()
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    window.addEventListener('blur', onClose)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  if (armed) return preview
  const active = categories.find((entry) => entry.id === category)
  return (
    <aside
      ref={panelRef}
      className="template-panel template-experimental-panel"
      data-category={category ?? 'categories'}
      data-testid="experimental-template-panel"
      aria-label={message('experimental.categories')}
      style={position}
    >
      <header>
        {active && <button type="button" className="experimental-back" title={message('experimental.back')} aria-label={message('experimental.back')} onClick={() => setCategory(null)}>‹</button>}
        <strong>{active ? message(active.labelKey) : message('experimental.title')}</strong>
        <button type="button" title={message('experimental.collapse')} aria-label={message('experimental.collapse')} onClick={onClose}>×</button>
      </header>
      {active ? (
        <div className="experimental-category-view" data-testid="experimental-category-view">
          {active.id === 'tlc' && (
            <button
              type="button"
              className="experimental-plate-tile"
              data-testid="experimental-tlc-plate"
              onPointerDown={(event) => start(event)}
            >
              <span className="experimental-plate-shape" aria-hidden />
              <span>{message('experimental.tlcPlate')}</span>
            </button>
          )}
          {active.id === 'equipment' && (
            <input type="search" className="equipment-search" placeholder={message('template.search')}
              aria-label={message('template.search')} value={query} onChange={event => setQuery(event.target.value)} />
          )}
          {active.id === 'equipment' && (
            <div className="experimental-equipment-grid" data-testid="experimental-equipment-grid">
              {!equipment.length && <p>{message('equipment.noMatches')}</p>}
              {equipment.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  className="experimental-equipment-tile"
                  data-testid={`experimental-equipment-${item.kind}`}
                  onPointerDown={(event) => start(event, item.kind)}
                >
                  <EquipmentThumbnail kind={item.kind} />
                  <span>{message(item.labelKey)}</span>
                </button>
              ))}
            </div>
          )}
          <p>{message(active.hintKey)}</p>
          {active.id === 'tlc' && <p className="experimental-tlc-drag-hint">{message('experimental.tlcDragHint')}</p>}
        </div>
      ) : (
        <div className="template-category-list" data-testid="experimental-category-list">
          {categories.map((entry) => (
            <button key={entry.id} type="button" data-testid={`experimental-category-${entry.id}`} onClick={() => setCategory(entry.id)}>
              <span>{message(entry.labelKey)}</span><span>›</span>
            </button>
          ))}
        </div>
      )}
      {preview}
    </aside>
  )
}
