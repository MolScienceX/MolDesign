import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CoordinateTransformation, Vec2 } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { documentService } from '../../services/document/documentService'
import {
  ensurePlateLanes,
  normalizePlate,
  plateBaselineY,
  plateColumns,
  plateFrontY,
  plateLaneCenter,
  plateRfFromY,
  plateNameLines,
  plateTextLayout,
  plateSpotY,
  type PlateObject,
} from '../../services/document/graphics'
import { getSelectedPlates, setSelectedPlate, subscribeToPlateSelection } from '../../services/canvas/plateSelection'
import { clearSelectedBrackets } from '../../services/canvas/bracketSelection'
import { isComposingKeyboardEvent, shouldBlockCanvasCommand } from '../../services/input/keyboardFocus'
import { getSelectedEquipment, setSelectedEquipment } from '../../services/canvas/equipmentSelection'
import { useRenderViewport } from '../../hooks/useRenderViewport'
import { documentStore } from '../../services/document/documentStore'
import { message } from '../../../../../shared/i18n'

interface PlateDraft {
  start: Vec2
  original: PlateObject
  pointerId: number
  ownerTabId: string
  plateId: string
}

interface SpotDraft {
  plateId: string
  laneId: string
  spotId: string
  startRf: number
  pointerId: number
  ownerTabId: string
}

interface SelectedSpot {
  laneId: string
  spotId: string
}

/** 最小薄层色谱板：独立于分子结构的画布图形，模型坐标、可选中、移动、调列和斑点。 */
export function PlateLayer({ plates, activeToolId }: { plates: PlateObject[]; activeToolId: string }) {
  useRenderViewport()
  const selection = useSyncExternalStore(subscribeToPlateSelection, getSelectedPlates)
  const selectedIds = selection?.ownerTabId === documentStore.activeTabId ? selection.ids : undefined
  const [editing, setEditing] = useState<{
    tab: string; plate: string; index: number; value: string; x: number; y: number
  } | null>(null)
  const [selectedSpot, setSelectedSpot] = useState<SelectedSpot | null>(null)
  const [preview, setPreview] = useState<PlateObject | null>(null)
  const draftRef = useRef<PlateDraft | null>(null)
  const spotDraftRef = useRef<SpotDraft | null>(null)
  const previewRef = useRef<PlateObject | null>(null)
  const layerRef = useRef<SVGSVGElement>(null)
  const captureRef = useRef<{ element: SVGSVGElement; pointerId: number } | null>(null)
  const ketcher = editorService.get()
  const render = ketcher?.editor.render
  const selecting = activeToolId === 'select:rectangle' || activeToolId === 'select:lasso'
  const erasing = activeToolId === 'eraser'
  const toView = (point: Vec2) => render ? CoordinateTransformation.modelToView(point, render) : point
  const toModel = useCallback((event: { clientX: number; clientY: number }) => {
    if (!render) throw new Error('画布尚未就绪')
    return CoordinateTransformation.pageToModel(event, render)
  }, [render])

  const releaseCapture = useCallback(() => {
    const capture = captureRef.current
    captureRef.current = null
    if (capture?.element.hasPointerCapture(capture.pointerId)) capture.element.releasePointerCapture(capture.pointerId)
  }, [])

  const cancelDraft = useCallback(() => {
    draftRef.current = null
    spotDraftRef.current = null
    previewRef.current = null
    setPreview(null)
    releaseCapture()
  }, [releaseCapture])

  useEffect(() => {
    cancelDraft()
    setSelectedSpot(null)
    setSelectedPlate(null)
  }, [activeToolId, cancelDraft])

  useEffect(() => {
    const clearOutside = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.canvas-region') && !target.closest('[data-plate-id]')) {
        setSelectedPlate(null)
        setSelectedSpot(null)
      }
    }
    const editor = ketcher?.editor
    const subscription = editor?.subscribe('selectionChange', () => {
      if (getSelectedPlates() && editorService.hasSelection()) {
        setSelectedPlate(null)
        setSelectedSpot(null)
      }
    })
    document.addEventListener('pointerdown', clearOutside, true)
    return () => {
      document.removeEventListener('pointerdown', clearOutside, true)
      if (subscription) editor?.unsubscribe('selectionChange', subscription)
      setSelectedPlate(null)
      setSelectedSpot(null)
    }
  }, [ketcher])

  useEffect(() => {
    const remove = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' || event.defaultPrevented || isComposingKeyboardEvent(event)) return
      const current = getSelectedPlates()
      if (!current || current.ownerTabId !== documentStore.activeTabId) return
      const target = event.target instanceof Element ? event.target : null
      if (shouldBlockCanvasCommand(target, document) || target?.closest('.template-experimental-panel')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      cancelDraft()
      if (selectedSpot && current.ids.size === 1) {
        const [plateId] = current.ids
        documentService.deletePlateSpot(plateId, selectedSpot.laneId, selectedSpot.spotId)
        setSelectedSpot(null)
      } else {
        const equipment = getSelectedEquipment()
        documentService.deletePlate(current.ids, equipment?.ownerTabId === current.ownerTabId ? equipment.ids : undefined)
        setSelectedPlate(null)
        setSelectedEquipment(null)
      }
    }
    window.addEventListener('keydown', remove, true)
    return () => window.removeEventListener('keydown', remove, true)
  }, [cancelDraft, selectedSpot])

  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') cancelDraft() }
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancelDraft)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancelDraft)
      cancelDraft()
    }
  }, [cancelDraft])

  if (!render) return null
  const commitName = (value: string) => {
    setEditing(null)
    if (!editing || editing.tab !== documentStore.activeTabId) return
    const live = documentService.getPlates().find(item => item.id === editing.plate)
    if (!live) return
    const lanes = ensurePlateLanes(live)
    const lane = lanes[editing.index]
    const name = value.trim()
    if (!lane || (lane.name ?? '') !== editing.value || name === editing.value) return
    if (name) lane.name = name
    else delete lane.name
    documentService.updatePlate({ ...live, lanes }, '修改薄层色谱物质名称')
  }
  const shown = preview ? plates.map((plate) => plate.id === preview.id ? preview : plate) : plates

  const startSpotMove = (event: React.PointerEvent<SVGCircleElement>, plate: PlateObject, laneId: string, spotId: string, rf: number) => {
    if (erasing) {
      event.preventDefault()
      event.stopPropagation()
      documentService.deletePlateSpot(plate.id, laneId, spotId)
      setSelectedSpot(null)
      return
    }
    if (!selecting || spotDraftRef.current || draftRef.current) return
    event.preventDefault()
    event.stopPropagation()
    ketcher?.editor.selection(null)
    clearSelectedBrackets()
    setSelectedPlate(plate.id, documentStore.activeTabId)
    setSelectedSpot({ laneId, spotId })
    spotDraftRef.current = { plateId: plate.id, laneId, spotId, startRf: rf, pointerId: event.pointerId, ownerTabId: documentStore.activeTabId }
    setPreview(normalizePlate(plate))
    previewRef.current = normalizePlate(plate)
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture(event.pointerId)
    captureRef.current = svg ? { element: svg, pointerId: event.pointerId } : null
  }

  const addSpotAt = (plate: PlateObject, event: { clientX: number; clientY: number }) => {
    const normalized = normalizePlate(plate)
    const point = toModel(event)
    const rf = plateRfFromY(normalized, point.y)
    if (rf === null) return
    const columns = plateColumns(normalized)
    const laneIndex = Math.max(0, Math.min(columns - 1, Math.floor((point.x - normalized.x) / normalized.width * columns)))
    const spot = documentService.addPlateSpot(normalized.id, laneIndex, rf)
    if (!spot) return
    const updated = documentService.getPlates().find((item) => item.id === plate.id)
    const lane = updated?.lanes?.find((item) => item.spots.some((candidate) => candidate.id === spot.id))
    setSelectedPlate(plate.id, documentStore.activeTabId)
    if (lane) setSelectedSpot({ laneId: lane.id, spotId: spot.id })
  }

  const addSpot = (event: React.MouseEvent<SVGGElement>, plate: PlateObject) => {
    const target = event.target
    if (target instanceof Element && target.closest('[data-spot-id]')) return
    if (!selecting) return
    event.preventDefault()
    event.stopPropagation()
    addSpotAt(plate, event)
  }

  return (
    <svg
      ref={layerRef}
      className="mold-plate-layer"
      data-testid="mold-plate-layer"
      onDragStart={(event) => event.preventDefault()}
      onPointerMove={(event) => {
        const active = spotDraftRef.current ?? draftRef.current
        if (active && event.pointerId !== active.pointerId) return
        if (active && documentStore.activeTabId !== active.ownerTabId) { cancelDraft(); return }
        try {
          const point = toModel(event)
          const spotDraft = spotDraftRef.current
          if (spotDraft) {
            const current = previewRef.current
            if (!current) return
            const rf = plateRfFromY(current, point.y)
            if (rf === null) return
            previewRef.current = {
              ...current,
              lanes: ensurePlateLanes(current).map((lane) => lane.id === spotDraft.laneId
                ? { ...lane, spots: lane.spots.map((spot) => spot.id === spotDraft.spotId ? { ...spot, rf } : spot) }
                : lane),
            }
            setPreview(previewRef.current)
            return
          }
          const draft = draftRef.current
          const current = previewRef.current
          if (!draft || !current) return
          previewRef.current = normalizePlate({
            ...current,
            x: draft.original.x + point.x - draft.start.x,
            y: draft.original.y + point.y - draft.start.y,
          })
          setPreview(previewRef.current)
        } catch {
          // 画布尚未就绪时忽略本次移动。
        }
      }}
      onPointerUp={(event) => {
        const spotDraft = spotDraftRef.current
        const plateDraft = draftRef.current
        const active = spotDraft ?? plateDraft
        if (!active || event.pointerId !== active.pointerId) return
        const current = previewRef.current
        const live = documentStore.activeTabId === active.ownerTabId
          ? documentService.getPlates().find((item) => item.id === active.plateId)
          : undefined
        cancelDraft()
        if (!current || !live) return
        if (spotDraft) {
          const { laneId, spotId, startRf } = spotDraft
          const prior = live.lanes?.find((lane) => lane.id === laneId)?.spots.find((spot) => spot.id === spotId)
          const moved = current.lanes?.find((lane) => lane.id === laneId)?.spots.find((spot) => spot.id === spotId)
          if (!prior || !moved || prior.rf !== startRf || Math.abs(moved.rf - startRf) <= 1e-6) return
          documentService.movePlateSpot(live.id, laneId, spotId, moved.rf)
        } else if (plateDraft) {
          const { x, y } = plateDraft.original
          if (live.x !== x || live.y !== y) return
          if (Math.abs(current.x - x) > 1e-6 || Math.abs(current.y - y) > 1e-6) {
            documentService.updatePlate({ ...live, x: current.x, y: current.y })
          }
        }
      }}
      onPointerCancel={(event) => { const active = spotDraftRef.current ?? draftRef.current; if (!active || event.pointerId === active.pointerId) cancelDraft() }}
    >
      {shown.map((plate) => {
        const normalized = normalizePlate(plate)
        const columns = plateColumns(normalized)
        const lanes = ensurePlateLanes(normalized)
        const topLeft = toView(new Vec2(normalized.x, normalized.y))
        const bottomRight = toView(new Vec2(normalized.x + normalized.width, normalized.y + normalized.height))
        const width = bottomRight.x - topLeft.x
        const height = bottomRight.y - topLeft.y
        if (width <= 0 || height <= 0) return null
        const laneWidth = width / columns
        const { nameSize, nameOffset, rfSize, rfWidth, offsets } = plateTextLayout(lanes, laneWidth, height)
        const baselineY = toView(new Vec2(normalized.x, plateBaselineY(normalized))).y
        const frontY = toView(new Vec2(normalized.x, plateFrontY(normalized))).y
        const startMove = (event: React.PointerEvent<SVGRectElement>) => {
          if (spotDraftRef.current || draftRef.current) return
          if (event.altKey && selecting) {
            event.preventDefault()
            event.stopPropagation()
            addSpotAt(normalized, event)
            return
          }
          if (erasing) {
            event.preventDefault()
            event.stopPropagation()
            documentService.deletePlate(plate.id)
            setSelectedPlate(null)
            setSelectedSpot(null)
            return
          }
          if (!selecting) return
          event.preventDefault()
          event.stopPropagation()
          ketcher?.editor.selection(null)
          clearSelectedBrackets()
          setSelectedEquipment(null)
          setSelectedPlate(plate.id, documentStore.activeTabId)
          setSelectedSpot(null)
          try {
            draftRef.current = { start: toModel(event), original: normalized, pointerId: event.pointerId, ownerTabId: documentStore.activeTabId, plateId: normalized.id }
            previewRef.current = normalized
            setPreview(normalized)
            const svg = event.currentTarget.ownerSVGElement
            svg?.setPointerCapture(event.pointerId)
            captureRef.current = svg ? { element: svg, pointerId: event.pointerId } : null
          } catch {
            // 画布未就绪时只选中，不启动移动。
          }
        }
        return (
          <g
            key={plate.id}
            data-plate-id={plate.id}
            data-plate-kind={plate.kind}
            data-plate-x={normalized.x}
            data-plate-y={normalized.y}
            data-plate-width={normalized.width}
            data-plate-height={normalized.height}
            data-plate-columns={columns}
            onDoubleClick={(event) => addSpot(event, normalized)}
          >
            <rect
              x={topLeft.x}
              y={topLeft.y}
              width={width}
              height={height}
              rx={2}
              className="tlc-plate"
              data-plate-selected={selectedIds?.has(plate.id) ? 'true' : undefined}
              onPointerDown={startMove}
            />
            <rect
              x={topLeft.x}
              y={topLeft.y}
              width={width}
              height={height}
              rx={2}
              className={`tlc-plate-frame${selectedIds?.has(plate.id) ? ' selected' : ''}`}
              pointerEvents="none"
            />
            {columns > 1 && Array.from({ length: columns - 1 }, (_, index) => {
              const x = topLeft.x + width * ((index + 1) / columns)
              return <line key={`divider-${index}`} x1={x} y1={topLeft.y + 2} x2={x} y2={topLeft.y + height - 2} className="tlc-lane-divider" pointerEvents="none" />
            })}
            <line x1={topLeft.x + 3} y1={frontY} x2={topLeft.x + width - 3} y2={frontY} className="tlc-plate-front" pointerEvents="none" />
            <line x1={topLeft.x + 3} y1={baselineY} x2={topLeft.x + width - 3} y2={baselineY} className="tlc-plate-baseline" pointerEvents="none" />
            {Array.from({ length: columns }, (_, index) => (
              <text
                key={`lane-label-${index}`}
                x={toView(new Vec2(plateLaneCenter(normalized, index), normalized.y)).x}
                y={topLeft.y + 10}
                className="tlc-lane-label"
                textAnchor="middle"
                pointerEvents="none"
              >{index + 1}</text>
            ))}
            {lanes.map((lane, index) => {
              const x = topLeft.x + (index + 0.5) * laneWidth
              const y = bottomRight.y + nameOffset
              const hint = message('experimental.substance')
              const lines = plateNameLines(lane.name || hint, laneWidth, nameSize)
              const edit = () => {
                if (!selecting || draftRef.current || spotDraftRef.current) return
                ketcher?.editor.selection(null)
                clearSelectedBrackets()
                setSelectedEquipment(null)
                setSelectedPlate(plate.id, documentStore.activeTabId)
                setSelectedSpot(null)
                setEditing({ tab: documentStore.activeTabId, plate: plate.id, index, value: lane.name ?? '', x, y })
              }
              return (
                <g key={'name-' + index} className="tlc-lane-name" data-lane={index}
                  role="button" aria-label={hint + ' ' + (index + 1)} tabIndex={selecting ? 0 : -1}
                  style={{ pointerEvents: selecting ? 'all' : 'none' }}
                  onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
                  onClick={edit} onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); edit() }
                  }}>
                  <title>{lane.name || hint}</title>
                  <rect x={x - laneWidth / 2} y={y - 1} width={laneWidth} height={Math.max(18, (nameSize + 2) * lines.length)} fill="transparent" />
                  <text x={x} y={y + nameSize} style={{ fontSize: nameSize }} textAnchor="middle" fill={lane.name ? '#202731' : '#85909e'}>
                    {lines.map((line, i) => <tspan key={i} x={x} dy={i ? nameSize + 2 : 0}>{line}</tspan>)}
                  </text>
                </g>
              )
            })}
            {lanes.flatMap((lane, laneIndex) => lane.spots.map((spot) => {
              const x = toView(new Vec2(plateLaneCenter(normalized, laneIndex), normalized.y)).x
              const y = toView(new Vec2(normalized.x, plateSpotY(normalized, spot.rf))).y
              const selected = selectedSpot?.laneId === lane.id && selectedSpot.spotId === spot.id
              return (
                <g key={spot.id} data-spot-id={spot.id} data-lane-index={laneIndex} data-rf={spot.rf.toFixed(4)}>
                  <circle
                    cx={x}
                    cy={y}
                    r={Math.min(7, laneWidth / 2)}
                    className="tlc-spot-hit"
                    onPointerDown={(event) => startSpotMove(event, normalized, lane.id, spot.id, spot.rf)}
                  />
                  <circle cx={x} cy={y} r={3.5} className={`tlc-spot${selected ? ' selected' : ''}`} pointerEvents="none" />
                  <text x={x} y={y + offsets.get(spot.id)!} textAnchor="middle" textLength={rfWidth} lengthAdjust="spacingAndGlyphs" style={{ fontSize: rfSize }} className="tlc-spot-rf" pointerEvents="none">{spot.rf.toFixed(2)}</text>
                </g>
              )
            }))}
            <text
              x={topLeft.x + width / 2}
              y={topLeft.y - 5}
              className="tlc-plate-label"
              textAnchor="middle"
              pointerEvents="none"
            >TLC · {columns}{message(columns === 1 ? 'experimental.lane' : 'experimental.lanes')}</text>
          </g>
        )
      })}
      {editing && editing.tab === documentStore.activeTabId && plates.some(p => p.id === editing.plate) && (
        <foreignObject x={Math.max(0, Math.min(editing.x - 78, (layerRef.current?.clientWidth || window.innerWidth) - 156))}
          y={Math.min(editing.y - 6, (layerRef.current?.clientHeight || window.innerHeight) - 34)} width={156} height={32} pointerEvents="all">
          <input className="tlc-name-input" aria-label={message('experimental.substance')} autoFocus
            defaultValue={editing.value} maxLength={64} onFocus={event => event.currentTarget.select()}
            onPointerDown={event => event.stopPropagation()} onBlur={event => {
              if (!event.currentTarget.dataset.cancelled) commitName(event.currentTarget.value)
            }}
            onKeyDown={event => {
              event.stopPropagation()
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.currentTarget.dataset.cancelled = 'true'
                setEditing(null)
              } else if (event.key === 'Enter') event.currentTarget.blur()
            }} />
        </foreignObject>
      )}
    </svg>
  )
}
