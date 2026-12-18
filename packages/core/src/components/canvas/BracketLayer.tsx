import { useCallback, useEffect, useRef, useState } from 'react'
import { CoordinateTransformation, Vec2 } from '../../ketcher'
import { documentService } from '../../services/document/documentService'
import { editorService } from '../../ketcher/editorService'
import { bracketCenter, bracketPaths, bracketTransform, normalizeAngle, normalizeBracket, pointerAngle, rotatedRectIntersectsPolygon, rotationAngle, segmentHitsRect, toBracketLocal, type BracketKind, type BracketObject } from '../../services/document/graphics'
import { useRenderViewport } from '../../hooks/useRenderViewport'
import { clearSelectedBrackets, setSelectedBrackets } from '../../services/canvas/bracketSelection'

interface Draft {
  mode: 'create' | 'move' | 'rotate'
  start: Vec2
  original: BracketObject
  /** 按下旋转手柄时的指针角度与括号中心（均为 client 坐标，度）。 */
  startPointerAngle?: number
  centerClient?: { x: number; y: number }
}

const ROTATE_HANDLE_GAP = 26
const ROTATE_COMMIT_EPSILON = 0.5

/** 两个角度之间的最小差值（度），跨 0/360 也对。 */
function angleDistance(a: number, b: number): number {
  const diff = Math.abs(normalizeAngle(a) - normalizeAngle(b))
  return Math.min(diff, 360 - diff)
}

export function BracketLayer({ brackets, activeToolId }: { brackets: BracketObject[]; activeToolId: string }) {
  useRenderViewport()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [preview, setPreview] = useState<BracketObject | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const previewRef = useRef<BracketObject | null>(null)
  const captureRef = useRef<{ element: SVGSVGElement; pointerId: number } | null>(null)
  const localPoints = useRef<Array<{ x: number; y: number }>>([])
  const ketcher = editorService.get()
  const render = ketcher?.editor.render
  const toView = (point: Vec2) => render ? CoordinateTransformation.modelToView(point, render) : point
  const toModel = useCallback((event: { clientX: number; clientY: number }) => {
    if (!render) throw new Error('画布尚未就绪')
    return CoordinateTransformation.pageToModel(event, render)
  }, [render])
  const toModelPoint = useCallback((point: { x: number; y: number }) => toModel({ clientX: point.x, clientY: point.y }), [toModel])
  const reportPointerError = (error: unknown) => {
    console.error('括号操作失败', error)
    const message = error instanceof Error ? error.message : String(error)
    window.dispatchEvent(new CustomEvent('moldesign:tool-error', { detail: `括号操作失败：${message}` }))
  }
  const kind: BracketKind = activeToolId === 'bracket.round' ? 'round' : activeToolId === 'bracket.curly' ? 'curly' : 'square'
  const drawing = activeToolId.startsWith('bracket.')
  const selecting = activeToolId === 'select:rectangle' || activeToolId === 'select:lasso'
  const erasing = activeToolId === 'eraser'
  const shown = preview && !brackets.some((bracket) => bracket.id === preview.id)
    ? [...brackets, preview]
    : brackets.map((bracket) => preview && bracket.id === preview.id ? preview : bracket)

  const releaseCapture = useCallback(() => {
    const capture = captureRef.current
    captureRef.current = null
    if (capture && capture.element.hasPointerCapture(capture.pointerId)) capture.element.releasePointerCapture(capture.pointerId)
  }, [])

  /** 取消拖动：不写入文档、不改角度，只丢弃预览。 */
  const cancelDraft = useCallback(() => {
    draftRef.current = null
    previewRef.current = null
    localPoints.current = []
    setPreview(null)
    releaseCapture()
  }, [releaseCapture])

  useEffect(() => {
    draftRef.current = null
    previewRef.current = null
    setPreview(null)
    clearSelectedBrackets()
  }, [activeToolId])

  useEffect(() => {
    // 拖动中按 Esc、窗口失焦都按取消处理；组件卸载（切标签、切工具）也要清掉，
    // 避免迟到的松手把角度写到另一个标签。
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && draftRef.current) cancelDraft()
    }
    const onBlur = () => { if (draftRef.current) cancelDraft() }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onBlur)
      draftRef.current = null
      previewRef.current = null
      releaseCapture()
    }
  }, [cancelDraft, releaseCapture])

  useEffect(() => {
    const remove = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('.chemical-properties-dialog')) return
      if (event.key === 'Delete' && selectedId) {
        event.preventDefault()
        documentService.deleteBracket(selectedId)
        clearSelectedBrackets()
        draftRef.current = null
        previewRef.current = null
        setPreview(null)
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', remove, true)
    return () => window.removeEventListener('keydown', remove, true)
  }, [selectedId])

  useEffect(() => {
    if (!selecting || !render) return
    // 用 ref 保存拖动轨迹：拖动期间 documentStore 会触发重渲染并重建 effect，
    // 闭包变量会被重置成空数组（曾导致框选永远选不中）。
    const pointsRef = localPoints
    const down = (event: PointerEvent) => {
      const target = event.target as Element
      if (event.button !== 0 || !target.closest('.canvas-region')) return
      // 点选色谱板或器材时清除原来的括号选区，避免同一次操作也改到括号。
      if (target.closest('[data-plate-id], [data-equipment-id]')) {
        clearSelectedBrackets()
        setSelectedId(null)
        pointsRef.current = []
        return
      }
      // 从旋转手柄开始的手势属于旋转，不参与框选：否则松手位置落在邻括号上时，
      // 这里的 findLast 会把邻括号选成目标，Delete 也会删错对象。
      if (target.closest('[data-bracket-handle]')) {
        pointsRef.current = []
        return
      }
      pointsRef.current = [{ x: event.clientX, y: event.clientY }]
    }
    const move = (event: PointerEvent) => {
      if (pointsRef.current.length > 0 && event.buttons === 1) pointsRef.current.push({ x: event.clientX, y: event.clientY })
    }
    const up = (event: PointerEvent) => {
      if (pointsRef.current.length === 0) return
      const points = [...pointsRef.current, { x: event.clientX, y: event.clientY }]
      const minX = Math.min(...points.map((point) => point.x))
      const maxX = Math.max(...points.map((point) => point.x))
      const minY = Math.min(...points.map((point) => point.y))
      const maxY = Math.max(...points.map((point) => point.y))
      pointsRef.current = []
      if (maxX - minX < 4 && maxY - minY < 4) return
      // 用 min/max 构造真实选择矩形（屏幕坐标），四个角转模型坐标后做 SAT：
      // 只 down/up 两点也得到 4 个角，且不依赖轨迹是否穿过括号。
      const selectionRectScreen = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ]
      const polygon = selectionRectScreen.map((point) => toModelPoint(point))
      const hit = brackets.findLast((bracket) => rotatedRectIntersectsPolygon(bracket, polygon))
      setSelectedBrackets(hit ? [hit.id] : [])
      if (hit) setSelectedId(hit.id)
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerup', up, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerup', up, true)
    }
  }, [selecting, brackets, render, toModelPoint])

  useEffect(() => {
    if (!erasing || !render) return
    let previous: { x: number; y: number } | null = null
    const down = (event: PointerEvent) => { previous = { x: event.clientX, y: event.clientY } }
    const move = (event: PointerEvent) => {
      const current = { x: event.clientX, y: event.clientY }
      if (event.buttons !== 1 || !(event.target as Element).closest('.canvas-region')) {
        previous = current
        return
      }
      for (const bracket of brackets) {
        // 橡皮：屏幕点先转模型点，再做逆旋转回到括号局部系，最后走未旋转的局部 AABB
        const tolerance = 6 / Math.max(0.01, render.options.zoom * render.options.microModeScale)
        const localPrevious = toBracketLocal(toModelPoint(previous ?? current), bracket)
        const localCurrent = toBracketLocal(toModelPoint(current), bracket)
        const normalized = normalizeBracket(bracket)
        const rect = {
          minX: normalized.x1 - tolerance,
          maxX: normalized.x2 + tolerance,
          minY: normalized.y1 - tolerance,
          maxY: normalized.y2 + tolerance,
        }
        if (segmentHitsRect(localPrevious, localCurrent, rect)) documentService.deleteBracket(bracket.id)
      }
      previous = current
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
    }
  }, [erasing, brackets, render, toModelPoint])

  if (!render) return null
  return (
    <svg
      className={`mold-bracket-layer ${drawing ? 'drawing' : ''}`}
      onDragStart={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (!drawing || previewRef.current) return
        event.preventDefault()
        try {
          const start = toModel(event)
          const original: BracketObject = { id: crypto.randomUUID(), kind, x1: start.x, y1: start.y, x2: start.x, y2: start.y }
          setSelectedId(original.id)
          draftRef.current = { mode: 'create', start, original }
          previewRef.current = original
          setPreview(original)
          event.currentTarget.setPointerCapture(event.pointerId)
          captureRef.current = { element: event.currentTarget, pointerId: event.pointerId }
        } catch (error) {
          reportPointerError(error)
        }
      }}
      onPointerMove={(event) => {
        const draft = draftRef.current
        const current = previewRef.current
        if (!draft || !current) return
        try {
          const point = toModel(event)
          if (draft.mode === 'create') {
            previewRef.current = { ...current, x2: point.x, y2: point.y }
          } else if (draft.mode === 'move') {
            const dx = point.x - draft.start.x
            const dy = point.y - draft.start.y
            previewRef.current = {
              ...current,
              x1: draft.original.x1 + dx,
              y1: draft.original.y1 + dy,
              x2: draft.original.x2 + dx,
              y2: draft.original.y2 + dy,
            }
          } else {
            if (draft.startPointerAngle === undefined || !draft.centerClient) return
            const currentAngle = pointerAngle(draft.centerClient, { x: event.clientX, y: event.clientY })
            previewRef.current = {
              ...draft.original,
              angle: rotationAngle(draft.original.angle, draft.startPointerAngle, currentAngle),
            }
          }
          setPreview(previewRef.current)
        } catch (error) {
          reportPointerError(error)
        }
      }}
      onPointerUp={(event) => {
        const current = previewRef.current
        const draft = draftRef.current
        draftRef.current = null
        previewRef.current = null
        localPoints.current = []
        if (current && draft) {
          const normalized = normalizeBracket(current)
          if (draft.mode === 'create') {
            if (normalized.x2 - normalized.x1 > 0.2 && normalized.y2 - normalized.y1 > 0.2) documentService.addBracket(normalized)
            else setSelectedId(null)
          } else if (draft.mode === 'move') {
            documentService.updateBracket(normalized)
          } else if (angleDistance(normalized.angle ?? 0, draft.original.angle ?? 0) > ROTATE_COMMIT_EPSILON) {
            // 一次拖动只提交一次角度变化；历史记录因此只需一步撤销。
            documentService.updateBracket({ ...draft.original, angle: normalized.angle }, '旋转括号')
          }
        }
        setPreview(null)
        releaseCapture()
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onPointerCancel={cancelDraft}
      onLostPointerCapture={() => { if (draftRef.current) cancelDraft() }}
    >
      {shown.map((bracket) => {
        const normalized = normalizeBracket(bracket)
        const topLeft = toView(new Vec2(normalized.x1, normalized.y1))
        const bottomRight = toView(new Vec2(normalized.x2, normalized.y2))
        const scaleX = (bottomRight.x - topLeft.x) / (normalized.x2 - normalized.x1 || 1)
        const scaleY = (bottomRight.y - topLeft.y) / (normalized.y2 - normalized.y1 || 1)
        const transform = bracketTransform(bracket, scaleX, scaleY, topLeft)
        const isCommitted = brackets.some((item) => item.id === bracket.id)
        const selectOrErase = (event: React.PointerEvent<SVGPathElement>) => {
          if (erasing) {
            event.preventDefault()
            event.stopPropagation()
            documentService.deleteBracket(bracket.id)
            return
          }
          if (!drawing && !selecting) return
          event.preventDefault()
          event.stopPropagation()
          setSelectedId(bracket.id)
          // 本地选中 ID 与排布使用的括号选区保持一致。
          setSelectedBrackets([bracket.id])
          if (selecting && selectedId !== bracket.id) return
          // 右键只更新选中，绝不启动拖动（否则右键菜单会顺带进入 move）
          if (event.button !== 0) return
          try {
            const original = normalizeBracket(bracket)
            draftRef.current = { mode: 'move', start: toModel(event), original }
            previewRef.current = original
            setPreview(original)
            const svg = event.currentTarget.ownerSVGElement
            svg?.setPointerCapture(event.pointerId)
            captureRef.current = svg ? { element: svg, pointerId: event.pointerId } : null
          } catch (error) {
            reportPointerError(error)
          }
        }
        const startRotate = (event: React.PointerEvent<SVGGElement>) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.stopPropagation()
          setSelectedId(bracket.id)
          setSelectedBrackets([bracket.id])
          localPoints.current = []
          try {
            const original = normalizeBracket(bracket)
            const svg = event.currentTarget.ownerSVGElement
            const rect = svg?.getBoundingClientRect()
            if (!svg || !rect) return
            const center = bracketCenter(original)
            const centerView = toView(new Vec2(center.x, center.y))
            const centerClient = { x: rect.left + centerView.x, y: rect.top + centerView.y }
            draftRef.current = {
              mode: 'rotate',
              start: new Vec2(center.x, center.y),
              original,
              startPointerAngle: pointerAngle(centerClient, { x: event.clientX, y: event.clientY }),
              centerClient,
            }
            previewRef.current = original
            setPreview(original)
            svg.setPointerCapture(event.pointerId)
            captureRef.current = { element: svg, pointerId: event.pointerId }
          } catch (error) {
            reportPointerError(error)
          }
        }
        // 旋转手柄画在屏幕坐标里：位置由括号的缩放与旋转算出，圆形不随非等比缩放变形。
        const width = normalized.x2 - normalized.x1
        const height = normalized.y2 - normalized.y1
        let handle: { stem: { x: number; y: number }; knob: { x: number; y: number } } | null = null
        if (isCommitted && selectedId === bracket.id && width > 0 && height > 0) {
          const angle = normalizeAngle(normalized.angle) * Math.PI / 180
          const pivot = { x: width / 2, y: height / 2 }
          const mapLocal = (x: number, y: number) => {
            let lx = x
            let ly = y
            if (angle) {
              const dx = x - pivot.x
              const dy = y - pivot.y
              lx = pivot.x + dx * Math.cos(angle) - dy * Math.sin(angle)
              ly = pivot.y + dx * Math.sin(angle) + dy * Math.cos(angle)
            }
            return { x: topLeft.x + lx * scaleX, y: topLeft.y + ly * scaleY }
          }
          const gap = ROTATE_HANDLE_GAP / Math.max(0.001, Math.abs(scaleY))
          handle = { stem: mapLocal(width / 2, 0), knob: mapLocal(width / 2, -gap) }
        }
        return (
          <g key={bracket.id} data-bracket-id={bracket.id}>
            {bracketPaths(bracket).map((path, index) => (
              <g key={`${bracket.id}-${index}`}>
                <path d={path} transform={transform} className={`bracket-path${selectedId === bracket.id ? ' selected' : ''}`} data-bracket-selected={selectedId === bracket.id ? 'true' : undefined} pointerEvents="none" />
                <path d={path} transform={transform} fill="none" stroke="transparent" strokeWidth={12 / Math.max(0.01, Math.min(Math.abs(scaleX), Math.abs(scaleY)))} pointerEvents="stroke" onPointerEnter={(event) => { if (erasing && event.buttons === 1) documentService.deleteBracket(bracket.id) }} onPointerDown={selectOrErase} />
              </g>
            ))}
            {handle && (
              <g
                data-bracket-handle={bracket.id}
                className="bracket-rotate-handle"
                style={{ cursor: draftRef.current?.mode === 'rotate' ? 'grabbing' : 'grab' }}
                onPointerDown={startRotate}
              >
                <line x1={handle.stem.x} y1={handle.stem.y} x2={handle.knob.x} y2={handle.knob.y} pointerEvents="none" />
                <circle cx={handle.knob.x} cy={handle.knob.y} r={7} />
                <circle cx={handle.knob.x} cy={handle.knob.y} r={13} className="bracket-rotate-handle-hit" />
              </g>
            )}
          </g>
        )
      })}
    </svg>
  )
}
