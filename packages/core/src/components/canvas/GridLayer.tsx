import { useEffect, useState } from 'react'
import { CoordinateTransformation } from '../../ketcher'
import { useRenderViewport } from '../../hooks/useRenderViewport'
import { editorService } from '../../ketcher/editorService'
import { syncGrid } from '../../services/canvas/gridService'

export function GridLayer({ enabled }: { enabled: boolean }) {
  const viewport = useRenderViewport()
  const [revision, setRevision] = useState(0)
  useEffect(() => editorService.onChange(() => setRevision((value) => value + 1)), [])
  useEffect(() => {
    const editor = editorService.get()?.editor
    if (!editor) return
    const frame = requestAnimationFrame(() => {
      const paper = editor.render.paper.canvas as SVGSVGElement
      const rect = editor.render.clientArea.getBoundingClientRect()
      const min = CoordinateTransformation.pageToModel({ clientX: rect.left, clientY: rect.top }, editor.render)
      const max = CoordinateTransformation.pageToModel({ clientX: rect.right, clientY: rect.bottom }, editor.render)
      syncGrid(paper, enabled, {
        minX: Math.min(min.x, max.x), minY: Math.min(min.y, max.y),
        maxX: Math.max(min.x, max.x), maxY: Math.max(min.y, max.y),
      }, editor.render.options.microModeScale)
    })
    return () => cancelAnimationFrame(frame)
  }, [enabled, viewport, revision])
  useEffect(() => () => {
    const paper = editorService.get()?.editor.render.paper.canvas as SVGSVGElement | undefined
    paper?.querySelector(':scope > g.mold-grid')?.remove()
  }, [])
  return null
}
