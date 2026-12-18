import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CoordinateTransformation, Vec2 } from '../../ketcher'
import { isComposingKeyboardEvent, shouldBlockCanvasCommand } from '../../services/input/keyboardFocus'
import { editorService } from '../../ketcher/editorService'
import { documentService } from '../../services/document/documentService'
import { documentStore } from '../../services/document/documentStore'
import { normalizeAngle, normalizeEquipment, type EquipmentObject } from '../../services/document/graphics'
import { EQUIPMENT_BY_KIND, type EquipmentDefinition } from '../../services/document/equipmentCatalog'
import { equipmentJointWorld, findEquipmentSnap, type EquipmentSnapResult } from '../../services/document/equipmentGeometry'
import { useRenderViewport } from '../../hooks/useRenderViewport'
import { EquipmentArtwork } from '../EquipmentArtwork'
import { getSelectedPlates, setSelectedPlate } from '../../services/canvas/plateSelection'
import { getSelectedEquipment, setSelectedEquipment, subscribeToEquipmentSelection } from '../../services/canvas/equipmentSelection'

interface Draft {
  mode: 'move' | 'scale'
  start: Vec2
  original: EquipmentObject
  pointerId: number
  ownerTabId: string
  objectId: string
  startDistance?: number
}

interface ScreenPoint { x: number; y: number }

interface RotationGesture {
  pointerId: number
  ownerTabId: string
  objectId: string
  original: EquipmentObject
  next: EquipmentObject
  cancelled: boolean
}

function rotatePoint(point: ScreenPoint, radians: number): ScreenPoint {
  return {
    x: point.x * Math.cos(radians) - point.y * Math.sin(radians),
    y: point.x * Math.sin(radians) + point.y * Math.cos(radians),
  }
}

export function EquipmentLayer({ equipment, activeToolId }: { equipment: EquipmentObject[]; activeToolId: string }) {
  useRenderViewport()
  const selection = useSyncExternalStore(subscribeToEquipmentSelection, getSelectedEquipment)
  const selectedIds = selection?.ownerTabId === documentStore.activeTabId ? selection.ids : undefined
  const [preview, setPreview] = useState<EquipmentObject | null>(null)
  const [snap, setSnap] = useState<EquipmentSnapResult | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const previewRef = useRef<EquipmentObject | null>(null)
  const captureRef = useRef<{ element: SVGSVGElement; pointerId: number } | null>(null)
  const rotationRef = useRef<RotationGesture | null>(null)
  const rotationCleanupRef = useRef<(() => void) | null>(null)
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
    previewRef.current = null
    setSnap(null)
    setPreview(null)
    releaseCapture()
  }, [releaseCapture])

  useEffect(() => {
    draftRef.current = null
    previewRef.current = null
    setPreview(null)
    setSnap(null)
    setSelectedEquipment(null)
  }, [activeToolId])

  useEffect(() => () => setSelectedEquipment(null), [])

  useEffect(() => {
    const clearOutside = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.canvas-region') && !target.closest('[data-equipment-id]')) setSelectedEquipment(null)
    }
    const editor = ketcher?.editor
    const subscription = editor?.subscribe('selectionChange', () => {
      if (selectedIds && editorService.hasSelection()) setSelectedEquipment(null)
    })
    document.addEventListener('pointerdown', clearOutside, true)
    return () => {
      document.removeEventListener('pointerdown', clearOutside, true)
      if (subscription) editor?.unsubscribe('selectionChange', subscription)
    }
  }, [ketcher, selectedIds])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const currentSelection = getSelectedEquipment()
      if (!currentSelection || currentSelection.ownerTabId !== documentStore.activeTabId) return
      const selectedIds = currentSelection.ids
      const target = event.target instanceof Element ? event.target : null
      if (isComposingKeyboardEvent(event) || shouldBlockCanvasCommand(target, document) || target?.closest('.template-experimental-panel')) return
      if (event.key === 'Delete') {
        // The plate layer commits a mixed selection as one undoable edit.
        if (getSelectedPlates()?.ownerTabId === currentSelection.ownerTabId) return
        event.preventDefault()
        event.stopImmediatePropagation()
        cancelDraft()
        documentService.deleteEquipment(selectedIds)
        setSelectedEquipment(null)
        return
      }
      if (selectedIds.size !== 1) return
      const current = documentStore.equipmentObjects.find((item) => selectedIds.has(item.id))
      if (!current) return
      if (event.key === '[' || event.key === ']') {
        event.preventDefault()
        documentService.updateEquipment({ ...current, angle: normalizeAngle((current.angle ?? 0) + (event.key === ']' ? 15 : -15)) }, '旋转化学器材')
      } else if (event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_') {
        event.preventDefault()
        const factor = event.key === '+' || event.key === '=' ? 1.1 : 0.9
        documentService.updateEquipment({ ...current, scale: current.scale * factor }, '缩放化学器材')
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [cancelDraft])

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

  const finishRotation = useCallback((commit: boolean) => {
    const gesture = rotationRef.current
    if (!gesture) return
    rotationRef.current = null
    rotationCleanupRef.current?.()
    rotationCleanupRef.current = null
    const stillOwned = documentStore.activeTabId === gesture.ownerTabId
      && documentStore.boundEditorTabId === gesture.ownerTabId
      && documentStore.equipmentObjects.some((item) => item.id === gesture.objectId)
    if (commit && !gesture.cancelled && stillOwned) {
      const current = documentStore.equipmentObjects.find((item) => item.id === gesture.objectId)
      const next = current ? { ...current, angle: gesture.next.angle } : null
      if (next && Math.abs((next.angle ?? 0) - (gesture.original.angle ?? 0)) > 0.5) {
        documentService.updateEquipment(next, '旋转化学器材')
      }
    }
    setPreview(null)
  }, [])

  const cancelRotation = useCallback(() => {
    if (!rotationRef.current) return
    rotationRef.current.cancelled = true
    finishRotation(false)
  }, [finishRotation])

  useEffect(() => {
    cancelRotation()
  }, [activeToolId, cancelRotation])

  useEffect(() => () => cancelRotation(), [cancelRotation])

  if (!render) return null
  const localToScreen = (definition: EquipmentDefinition, item: EquipmentObject, point: ScreenPoint): ScreenPoint => {
    const topLeft = toView(new Vec2(item.x, item.y))
    const unit = toView(new Vec2(item.x + definition.modelWidth, item.y))
    const k = (unit.x - topLeft.x) / definition.viewWidth * item.scale
    const radians = normalizeAngle(item.angle) * Math.PI / 180
    const center = { x: topLeft.x + definition.viewWidth / 2 * k, y: topLeft.y + definition.viewHeight / 2 * k }
    const relative = rotatePoint({ x: (point.x - definition.viewWidth / 2) * k, y: (point.y - definition.viewHeight / 2) * k }, radians)
    return { x: center.x + relative.x, y: center.y + relative.y }
  }
  const snapTargetObject = snap ? equipment.find((item) => item.id === snap.targetId) : undefined
  const snapTargetDefinition = snapTargetObject ? EQUIPMENT_BY_KIND.get(snapTargetObject.kind) : undefined
  const snapTargetJoint = snapTargetDefinition && snap ? snapTargetDefinition.joints.find((joint) => joint.id === snap.targetJointId) : undefined
  const snapTargetScreen = snapTargetObject && snapTargetDefinition && snapTargetJoint
    ? localToScreen(snapTargetDefinition, snapTargetObject, { x: snapTargetJoint.x, y: snapTargetJoint.y })
    : null
  const shown = preview ? equipment.map((item) => item.id === preview.id ? preview : item) : equipment

  return (
    <svg
      className="mold-equipment-layer"
      data-testid="mold-equipment-layer"
      onDragStart={(event) => event.preventDefault()}
      onPointerMove={(event) => {
        const draft = draftRef.current
        const current = previewRef.current
        if (!draft || !current || event.pointerId !== draft.pointerId) return
        if (documentStore.activeTabId !== draft.ownerTabId) { cancelDraft(); return }
        try {
          if (draft.mode === 'move') {
            const point = toModel(event)
            const candidate = normalizeEquipment({ ...draft.original, x: draft.original.x + point.x - draft.start.x, y: draft.original.y + point.y - draft.start.y })
            const found = findEquipmentSnap(candidate, equipment, (kind) => EQUIPMENT_BY_KIND.get(kind))
            setSnap(found)
            previewRef.current = found ? normalizeEquipment({ ...candidate, angle: found.angle, x: candidate.x + found.dx, y: candidate.y + found.dy }) : candidate
          } else if (draft.mode === 'scale' && draft.startDistance) {
            const definition = EQUIPMENT_BY_KIND.get(current.kind)!
            const center = localToScreen(definition, current, { x: definition.viewWidth / 2, y: definition.viewHeight / 2 })
            const distance = Math.hypot(event.clientX - center.x, event.clientY - center.y)
            previewRef.current = normalizeEquipment({ ...current, scale: draft.original.scale * distance / draft.startDistance })
          }
          setPreview(previewRef.current)
        } catch {
          // 画布尚未就绪时忽略本次拖动。
        }
      }}
      onPointerUp={(event) => {
        const current = previewRef.current
        const draft = draftRef.current
        if (!draft || event.pointerId !== draft.pointerId) return
        const { original, ownerTabId, objectId, mode } = draft
        const stillOwned = documentStore.activeTabId === ownerTabId
          && documentStore.boundEditorTabId === ownerTabId
          && documentStore.equipmentObjects.some(item => item.id === objectId)
        cancelDraft()
        if (!current || !stillOwned) return
        // Alignment can change the angle alone when the origin is already correct.
        const changed = Math.abs(current.x - original.x) > 1e-6
          || Math.abs(current.y - original.y) > 1e-6
          || Math.abs((current.angle ?? 0) - (original.angle ?? 0)) > 1e-6
          || Math.abs(current.scale - original.scale) > 1e-6
        if (changed) documentService.updateEquipment(current, mode === 'scale' ? '缩放化学器材' : '移动化学器材')
      }}
      onPointerCancel={(event) => {
        if (event.pointerId === draftRef.current?.pointerId) cancelDraft()
      }}
    >
      {shown.map((item) => {
        const definition = EQUIPMENT_BY_KIND.get(item.kind)
        if (!definition) return null
        const normalized = normalizeEquipment(item)
        const topLeft = toView(new Vec2(normalized.x, normalized.y))
        const unit = toView(new Vec2(normalized.x + definition.modelWidth, normalized.y))
        const k = (unit.x - topLeft.x) / definition.viewWidth * normalized.scale
        if (k <= 0) return null
        const center = { x: topLeft.x + definition.viewWidth / 2 * k, y: topLeft.y + definition.viewHeight / 2 * k }
        const radians = normalizeAngle(normalized.angle) * Math.PI / 180
        const selected = selectedIds?.has(normalized.id)
        const corners = [
          { x: 0, y: 0 }, { x: definition.viewWidth, y: 0 },
          { x: definition.viewWidth, y: definition.viewHeight }, { x: 0, y: definition.viewHeight },
        ].map((corner) => {
          const rotated = rotatePoint({ x: (corner.x - definition.viewWidth / 2) * k, y: (corner.y - definition.viewHeight / 2) * k }, radians)
          return { x: center.x + rotated.x, y: center.y + rotated.y }
        })
        const rotateHandle = localToScreen(definition, normalized, { x: definition.viewWidth / 2, y: -60 })
        const scaleHandle = localToScreen(definition, normalized, { x: definition.viewWidth + 12, y: definition.viewHeight + 12 })
        const startMove = (event: React.PointerEvent<SVGGElement>) => {
          if (erasing) {
            event.preventDefault(); event.stopPropagation()
            documentService.deleteEquipment(normalized.id)
            setSelectedEquipment(null)
            return
          }
          if (!selecting || draftRef.current || rotationRef.current) return
          event.preventDefault(); event.stopPropagation()
          ketcher?.editor.selection(null)
          setSelectedPlate(null)
          setSelectedEquipment(normalized.id, documentStore.activeTabId)
          setSnap(null)
          try {
            draftRef.current = { mode: 'move', start: toModel(event), original: normalized, pointerId: event.pointerId, ownerTabId: documentStore.activeTabId, objectId: normalized.id }
            previewRef.current = normalized
            setPreview(normalized)
            const svg = event.currentTarget.ownerSVGElement
            svg?.setPointerCapture(event.pointerId)
            captureRef.current = svg ? { element: svg, pointerId: event.pointerId } : null
          } catch { /* 画布未就绪时只选中 */ }
        }
        const startHandle = (mode: 'rotate' | 'scale') => (event: React.PointerEvent<SVGCircleElement>) => {
          if (!selecting || draftRef.current || rotationRef.current) return
          event.preventDefault(); event.stopPropagation()
          setSelectedPlate(null)
          setSelectedEquipment(normalized.id, documentStore.activeTabId)
          setSnap(null)
          const centerPoint = localToScreen(definition, normalized, { x: definition.viewWidth / 2, y: definition.viewHeight / 2 })
          if (mode === 'rotate') {
            cancelDraft()
            const gesture: RotationGesture = {
              pointerId: event.pointerId,
              ownerTabId: documentStore.activeTabId,
              objectId: normalized.id,
              original: normalized,
              next: normalizeEquipment({ ...normalized, angle: normalizeAngle((normalized.angle ?? 0) + 15) }),
              cancelled: false,
            }
            rotationRef.current = gesture
            setPreview(gesture.next)
            const startX = event.clientX
            const move = (pointerEvent: PointerEvent) => {
              if (rotationRef.current !== gesture || pointerEvent.pointerId !== gesture.pointerId) return
              if (documentStore.activeTabId !== gesture.ownerTabId) {
                cancelRotation()
                return
              }
              gesture.next = normalizeEquipment({ ...normalized, angle: normalizeAngle((normalized.angle ?? 0) + (pointerEvent.clientX - startX) * 1.5) })
              setPreview(gesture.next)
            }
            const up = (pointerEvent: PointerEvent) => {
              if (pointerEvent.pointerId !== gesture.pointerId) return
              finishRotation(true)
            }
            const cancel = () => cancelRotation()
            const onKey = (keyboardEvent: KeyboardEvent) => {
              if (keyboardEvent.key === 'Escape') {
                keyboardEvent.preventDefault()
                cancelRotation()
              }
            }
            const onVisibility = () => { if (document.visibilityState === 'hidden') cancelRotation() }
            const onDocumentChange = () => { if (documentStore.activeTabId !== gesture.ownerTabId) cancelRotation() }
            rotationCleanupRef.current = () => {
              window.removeEventListener('pointermove', move, true)
              window.removeEventListener('pointerup', up, true)
              window.removeEventListener('pointercancel', cancel, true)
              window.removeEventListener('keydown', onKey, true)
              window.removeEventListener('blur', cancel)
              document.removeEventListener('visibilitychange', onVisibility)
              documentStore.listeners.delete(onDocumentChange)
            }
            window.addEventListener('pointermove', move, true)
            window.addEventListener('pointerup', up, true)
            window.addEventListener('pointercancel', cancel, true)
            window.addEventListener('keydown', onKey, true)
            window.addEventListener('blur', cancel)
            document.addEventListener('visibilitychange', onVisibility)
            documentStore.listeners.add(onDocumentChange)
            return
          }
          draftRef.current = {
            mode,
            start: toModel(event),
            original: normalized,
            pointerId: event.pointerId,
            ownerTabId: documentStore.activeTabId,
            objectId: normalized.id,
            startDistance: Math.max(1, Math.hypot(event.clientX - centerPoint.x, event.clientY - centerPoint.y)),
          }
          previewRef.current = normalized
          setPreview(normalized)
          const svg = event.currentTarget.ownerSVGElement
          svg?.setPointerCapture(event.pointerId)
          captureRef.current = svg ? { element: svg, pointerId: event.pointerId } : null
        }
        return (
          <g key={normalized.id} data-equipment-id={normalized.id} data-equipment-kind={normalized.kind}
             data-equipment-x={normalized.x} data-equipment-y={normalized.y}
             data-equipment-scale={normalized.scale} data-equipment-angle={normalized.angle ?? 0}
             data-equipment-selected={selected ? 'true' : undefined}
             data-equipment-snap-target={snap?.movingId === normalized.id ? snap.targetId : undefined}
             data-equipment-snap-joint={snap?.movingId === normalized.id ? snap.targetJointId : undefined}>
            <g transform={`translate(${center.x} ${center.y}) rotate(${normalized.angle ?? 0}) scale(${k}) translate(${-definition.viewWidth / 2} ${-definition.viewHeight / 2})`}
               onPointerDown={startMove} className={`equipment-body${selected ? ' selected' : ''}`}>
              <rect x="0" y="0" width={definition.viewWidth} height={definition.viewHeight} fill="transparent" stroke="none" pointerEvents="all" />
              <EquipmentArtwork markup={definition.sourceMarkup} />
            </g>
            {selected && (
              <g className="equipment-selection" data-equipment-handles={normalized.id}>
                <polygon points={corners.map((corner) => `${corner.x},${corner.y}`).join(' ')} fill="none" pointerEvents="none" />
                {selectedIds?.size === 1 && <>
                  <line x1={center.x} y1={center.y} x2={rotateHandle.x} y2={rotateHandle.y} />
                  <circle data-equipment-handle="rotate" cx={rotateHandle.x} cy={rotateHandle.y} r="6" onPointerDown={startHandle('rotate')} />
                  <circle data-equipment-handle="scale" cx={scaleHandle.x} cy={scaleHandle.y} r="6" onPointerDown={startHandle('scale')} />
                </>}
              </g>
            )}
            <g className="equipment-joint-sensors" pointerEvents="none">
              {definition.joints.map((joint) => {
                const screen = localToScreen(definition, normalized, { x: joint.x, y: joint.y })
                const world = equipmentJointWorld(normalized, definition, joint)
                return <circle key={joint.id} data-joint-sensor={joint.id} data-joint-equipment={normalized.id}
                  data-joint-world={`${world.x} ${world.y}`} data-joint-direction={`${world.dx} ${world.dy}`}
                  data-joint-screen={`${screen.x} ${screen.y}`} data-joint-radius-screen={joint.acceptRadius * k}
                  cx={screen.x} cy={screen.y} r="8" fill="transparent" />
              })}
            </g>
          </g>
        )
      })}
      {snapTargetScreen && (
        <g className="equipment-snap-indicator" data-equipment-snap-indicator={snap?.targetId} pointerEvents="none">
          <circle cx={snapTargetScreen.x} cy={snapTargetScreen.y} r="11" fill="none" stroke="#d94d3f" strokeWidth="2" strokeDasharray="3 3" />
        </g>
      )}
    </svg>
  )
}
