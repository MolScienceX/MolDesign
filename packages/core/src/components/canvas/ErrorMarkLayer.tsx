import { useMemo, useState } from 'react'
import { CoordinateTransformation, Vec2 } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { segmentsOverlap } from '../../services/canvas/structureGeometry'
import { useRenderViewport } from '../../hooks/useRenderViewport'

interface ErrorMark {
  id: string
  point: Vec2
}

function overlapMarks(): ErrorMark[] {
  const editor = editorService.get()?.editor
  if (!editor) return []
  const struct = editor.struct()
  const atoms = [...struct.atoms.entries()]
  const marks: ErrorMark[] = []
  for (let left = 0; left < atoms.length; left++) {
    for (let right = left + 1; right < atoms.length; right++) {
      const [aId, a] = atoms[left]
      const [bId, b] = atoms[right]
      if (Math.hypot(a.pp.x - b.pp.x, a.pp.y - b.pp.y) < 0.3) {
        marks.push({ id: `atoms-${aId}-${bId}`, point: new Vec2((a.pp.x + b.pp.x) / 2, (a.pp.y + b.pp.y) / 2) })
      }
    }
  }
  const bonds = [...struct.bonds.entries()].flatMap(([id, bond]) => {
    const begin = struct.atoms.get(bond.begin)?.pp
    const end = struct.atoms.get(bond.end)?.pp
    return begin && end ? [{ id, bond, begin, end }] : []
  })
  for (let left = 0; left < bonds.length; left++) {
    for (let right = left + 1; right < bonds.length; right++) {
      const a = bonds[left]
      const b = bonds[right]
      if (a.bond.begin === b.bond.begin || a.bond.begin === b.bond.end || a.bond.end === b.bond.begin || a.bond.end === b.bond.end) continue
      if (segmentsOverlap(a.begin, a.end, b.begin, b.end)) {
        marks.push({
          id: `bonds-${a.id}-${b.id}`,
          point: new Vec2((a.begin.x + a.end.x + b.begin.x + b.end.x) / 4, (a.begin.y + a.end.y + b.begin.y + b.end.y) / 4),
        })
      }
    }
  }
  return marks
}

export function ErrorMarkLayer({ results }: { results: Record<string, string> }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const viewport = useRenderViewport()
  const render = editorService.get()?.editor.render
  const marks = useMemo(overlapMarks, [results, viewport])
  const general = Object.entries(results).filter(([type, message]) => message && !type.includes('overlapping'))
  if (!render) return null
  return (
    <>
      <svg className="error-mark-layer" data-zoom={viewport.zoom}>
        {marks.map((mark) => {
          const point = CoordinateTransformation.modelToView(mark.point, render)
          return <path key={mark.id} data-testid="error-mark" d={`M${point.x - 12},${point.y}q3,-4 6,0t6,0t6,0t6,0`} />
        })}
      </svg>
      {general.length > 0 && (
        <div className="error-summary">
          <button type="button" title="查看结构问题" aria-label="查看结构问题" onClick={() => setDetailsOpen((open) => !open)} />
          {detailsOpen && <ul>{general.map(([type, message]) => <li key={type}>{message}</li>)}</ul>}
        </div>
      )}
    </>
  )
}
