import { useEffect, useRef, useState } from 'react'
import { Vec2 } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { documentService } from '../../services/document/documentService'

interface Point { id: number; x: number; y: number }

const clampAngle = (value: number) => Math.max(-89, Math.min(89, value))

export function PerspectiveDialog({ activeTabId, onClose }: { activeTabId: string; onClose: () => void }) {
  const [points] = useState<Point[]>(() => editorService.getSelectedAtomPositions())
  const [selection] = useState(() => editorService.selection())
  const originTab = useRef(documentService.getState().activeTabId)
  const cancelRef = useRef<() => void>(() => undefined)
  const [xAngle, setXAngle] = useState(0)
  const [yAngle, setYAngle] = useState(0)
  const [xDraft, setXDraft] = useState('0')
  const [yDraft, setYDraft] = useState('0')
  const angles = useRef({ x: 0, y: 0 })
  const [error, setError] = useState('')
  const applied = useRef(false)
  const committed = useRef(false)
  const applying = useRef(false)
  const lastRevision = useRef(documentService.getDocumentRevision())

  useEffect(() => {
    const origin = originTab.current
    if (points.length > 0) editorService.beginPerspectivePreview()
    return () => {
      // 面板被其它对话框替换或关闭时清理发起稿上的临时投影；正常完成不回滚。
      if (points.length > 0 && !committed.current && documentService.getState().activeTabId === origin) {
        editorService.restoreProjectedAtomPositions(points)
      }
      editorService.endPerspectivePreview()
    }
  }, [points])

  useEffect(() => {
    if (activeTabId === originTab.current) return
    // 切离发起图稿：只把 A 里本次投影的坐标放回，绝不动后来新增内容或 B。
    if (points.length > 0) documentService.restoreProjectionOnTab(originTab.current, points)
    onClose()
  }, [activeTabId, onClose, points])

  useEffect(() => {
    // 用户改用绘图工具时先结束未确认的透视，再让工具落到恢复后的结构上。
    const onToolChange = () => cancelRef.current()
    window.addEventListener('moldesign:tool-change', onToolChange)
    return () => window.removeEventListener('moldesign:tool-change', onToolChange)
  }, [])

  useEffect(() => {
    // 用户通过撤销、菜单或文字编辑改动结构时先结束未确认的透视，避免确认快照过期。
    const onExternalChange = () => {
      if (committed.current || applying.current) return
      if (documentService.getDocumentRevision() !== lastRevision.current) cancelRef.current()
    }
    window.addEventListener('moldesign:selection-change', onExternalChange)
    return () => window.removeEventListener('moldesign:selection-change', onExternalChange)
  }, [])

  const apply = (nextX: number, nextY: number, syncDraft = true) => {
    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return
    const xValue = clampAngle(nextX)
    const yValue = clampAngle(nextY)
    angles.current = { x: xValue, y: yValue }
    setXAngle(xValue)
    setYAngle(yValue)
    if (syncDraft) {
      setXDraft(String(xValue))
      setYDraft(String(yValue))
    }
    setError('')
    applying.current = true
    try {
      const centerX = points.reduce((sum, point) => sum + point.x, 0) / Math.max(1, points.length)
      const centerY = points.reduce((sum, point) => sum + point.y, 0) / Math.max(1, points.length)
      const x = xValue * Math.PI / 180
      const y = yValue * Math.PI / 180
      const projected = points.map((point) => {
        const relativeX = point.x - centerX
        const relativeY = point.y - centerY
        const rotatedY = relativeY * Math.cos(x)
        const z = relativeY * Math.sin(x)
        return new Vec2(
          centerX + relativeX * Math.cos(y) - z * Math.sin(y),
          centerY + rotatedY,
        )
      })
      editorService.setProjectedAtomPositions(projected.map((point, index) => ({ id: points[index].id, point })), false)
      applied.current = true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      applying.current = false
      lastRevision.current = documentService.getDocumentRevision()
    }
  }

  /** 数字框允许 "-" 这种中间态；只有完整有限数才立即重算，失焦时再归一化。 */
  const editDraft = (axis: 'x' | 'y', value: string) => {
    if (axis === 'x') setXDraft(value)
    else setYDraft(value)
    if (value.trim() === '' || value.trim() === '-' || value.trim() === '+') return
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return
    const clamped = clampAngle(parsed)
    if (clamped !== parsed) {
      apply(axis === 'x' ? clamped : angles.current.x, axis === 'y' ? clamped : angles.current.y, true)
      return
    }
    apply(axis === 'x' ? parsed : angles.current.x, axis === 'y' ? parsed : angles.current.y, false)
  }

  const commitDraft = (axis: 'x' | 'y') => {
    const text = axis === 'x' ? xDraft : yDraft
    const parsed = Number(text)
    if (text.trim() === '' || !Number.isFinite(parsed)) {
      apply(angles.current.x, angles.current.y, true)
      return
    }
    apply(axis === 'x' ? parsed : angles.current.x, axis === 'y' ? parsed : angles.current.y, true)
  }

  const cancel = () => {
    if (points.length > 0) editorService.restoreProjectedAtomPositions(points)
    onClose()
  }
  cancelRef.current = cancel

  const finish = () => {
    committed.current = true
    if (points.length > 0 && applied.current) {
      const atomIds = points.map((point) => point.id)
      const final = editorService.getAtomPositions(atomIds)
      const signature = (positions: Point[]) => positions.map((point) => `${point.x.toFixed(3)},${point.y.toFixed(3)}`).join('|')
      if (signature(points) !== signature(final)) {
        documentService.recordPerspectiveChange(points, final, selection)
      }
    }
    onClose()
  }

  return (
    <section className="perspective-panel" role="dialog" aria-label="结构透视">
      <header><strong>结构透视</strong><button type="button" aria-label="关闭" onClick={cancel}>×</button></header>
      {points.length === 0 ? <p>请先选择需要透视的结构。</p> : (
        <>
          <p>在二维画布中调整选中结构的 X/Y 投影，不生成三维构象。</p>
          <label>X 轴倾斜（{xAngle}°）<input aria-label="X轴倾斜" type="range" min="-89" max="89" value={xAngle} onChange={(event) => apply(Number(event.target.value), angles.current.y)} /></label>
          <label>X 轴角度<input aria-label="X轴角度" type="number" min="-89" max="89" value={xDraft} onChange={(event) => editDraft('x', event.target.value)} onBlur={() => commitDraft('x')} /></label>
          <label>Y 轴倾斜（{yAngle}°）<input aria-label="Y轴倾斜" type="range" min="-89" max="89" value={yAngle} onChange={(event) => apply(angles.current.x, Number(event.target.value))} /></label>
          <label>Y 轴角度<input aria-label="Y轴角度" type="number" min="-89" max="89" value={yDraft} onChange={(event) => editDraft('y', event.target.value)} onBlur={() => commitDraft('y')} /></label>
          <div className="perspective-actions"><button type="button" onClick={() => apply(0, 0)}>重置</button><button type="button" className="primary" onClick={finish}>完成</button></div>
        </>
      )}
      {error && <p className="dialog-error" role="alert">{error}</p>}
    </section>
  )
}
