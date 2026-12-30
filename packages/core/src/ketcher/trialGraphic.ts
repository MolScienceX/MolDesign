import type { TrialGraphic, TrialLinks } from '../../../plugin-sdk/src'
import { pickDocumentStyle, type DocumentStyle } from '../../../../shared/preferences'
import { drawStructure } from './drawStructure'

function geometry(svg: SVGSVGElement, mol: string) {
  const root = svg.getCTM()?.inverse()
  if (!root) throw new Error('Missing SVG coordinate system')
  const rows = mol.split(/\r?\n/)
  const na = Number(rows[3].slice(0, 3))
  const nb = Number(rows[3].slice(3, 6))
  const centers = Array.from({ length: na }, (_, i) => {
    const node = svg.querySelector<SVGGraphicsElement>('[data-atom-id="' + i + '"]')
    const transform = node?.getCTM()
    if (!node || !transform) throw new Error('Missing rendered atom ' + i)
    const box = node.getBBox()
    const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2)
      .matrixTransform(root.multiply(transform))
    if (![point.x, point.y].every(Number.isFinite)) throw new Error('Invalid coordinates')
    const matrix = root.multiply(transform)
    const a = new DOMPoint(box.x, box.y).matrixTransform(matrix)
    const b = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(matrix)
    return { id: 'r' + i, x: point.x, y: point.y, bounds: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y } }
  })
  const lengths: number[] = []
  const edges = Array.from({ length: nb }, (_, i) => {
    const line = rows[4 + na + i]
    const a = Number(line.slice(0, 3)) - 1
    const b = Number(line.slice(3, 6)) - 1
    const from = centers[a]
    const to = centers[b]
    if (!from || !to || a === b) throw new Error('Invalid bond endpoints')
    lengths.push(Math.hypot(to.x - from.x, to.y - from.y))
    return { id: 'b' + i, from: from.id, to: to.id }
  })
  const length = lengths.sort((a, b) => a - b)[Math.floor(nb / 2)] ?? 30
  if (!(length > 0)) throw new Error('Overlapping atoms')
  return {
    atoms: centers.map(atom => ({ ...atom, radius: length * 0.24 })),
    bonds: edges.map(edge => ({ ...edge, radius: length * 0.11 })),
  }
}

// All renderer DOM access stays inside the adapter. The recipient only uses
// the versioned hit regions and never needs to inspect a vendor SVG layer.
export function renderTrialGraphic(
  mol: string, links: TrialLinks, snapshotId: string, options: DocumentStyle,
): TrialGraphic {
  if (snapshotId !== links.snapshotId || !snapshotId) throw new Error('Mismatched snapshot')
  const host = document.createElement('div')
  host.dataset.testid = 'ketcher-canvas'
  host.style.cssText = 'width:880px;height:330px;position:fixed;left:-10000px;top:0;'
  document.body.appendChild(host)
  try {
    const style: Record<string, string | number | boolean> = {}
    for (const [key, value] of Object.entries(pickDocumentStyle({ ...options }))) {
      if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
        style[key] = value
      }
    }
    // Preserve the original drawing options inside the host. Only the
    // projected style above crosses the boundary with the SVG.
    const svg = drawStructure(host, { purpose: 'nmr', mol, style: options })
    const { atoms, bonds } = geometry(svg, mol)
    const ids = new Set(atoms.map(a => a.id))
    if (links.groups.some(group => [...group.resultIds, ...group.anchorIds].some(id => !ids.has(id)))) {
      throw new Error('Unknown result atom')
    }
    const box = svg.getBBox()
    const pad = Math.max(4, ...atoms.map(a => a.radius))
    const viewBox = [box.x - pad, box.y - pad, box.width + 2 * pad, box.height + 2 * pad] as const
    svg.setAttribute('viewBox', viewBox.join(' '))
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    for (const element of [svg, ...svg.querySelectorAll('*')]) {
      for (const attr of element.getAttributeNames()) {
        if (/^(data-|on)/i.test(attr)) element.removeAttribute(attr)
      }
    }
    if (svg.querySelector('script,foreignObject,image,use,a')) throw new Error('Unexpected structure markup')
    return { version: 1, snapshotId, structureId: links.structureId, viewBox, style,
      svg: new XMLSerializer().serializeToString(svg), atoms, bonds }
  } finally {
    host.remove()
  }
}
