import { Scale, type Ketcher } from 'ketcher-core'
import { isChargeScale } from '../../../../shared/preferences'
import type { ColorOverrideMap } from './editorAdapter'

type Render = Ketcher['editor']['render']
type Point = { x: number; y: number }
type Box = Point & { width: number; height: number }

// Distances use model units (one standard bond), never viewport pixels.
// Clamp the group centre, so a charge + radical or two dots stay together.
export function limitMarkerOffset(offset: Point): Point {
  const distance = Math.hypot(offset.x, offset.y)
  const radius = 0.75
  if (distance <= radius) return offset
  const factor = radius / distance
  return { x: offset.x * factor, y: offset.y * factor }
}

function distanceToSegment(point: Point, end: Point): number {
  const length2 = end.x ** 2 + end.y ** 2
  const t = length2 ? Math.max(0, Math.min(1, (point.x * end.x + point.y * end.y) / length2)) : 0
  return Math.hypot(point.x - t * end.x, point.y - t * end.y)
}

// Coordinates here are relative to the atom, in unzoomed drawing units.
// Prefer the open side of a bend. For visible elements try superscript positions first.
export function chargePosition(bonds: Point[], obstacles: Box[], radius: number, halfGap: number, skeletal: boolean): Point {
  const directions = skeletal ? [-90, 90, -45, -135, 45, 135, 0, 180] : [-45, -135, 45, 135, -90, 90, 0, 180]
  let best = { x: 0, y: -radius - 3 }
  let bestScore = -Infinity
  for (const [index, degrees] of directions.entries()) {
    const angle = degrees * Math.PI / 180
    const towardBond = bonds.reduce((penalty, end) => Math.max(penalty,
      (Math.cos(angle) * end.x + Math.sin(angle) * end.y) / (Math.hypot(end.x, end.y) || 1)), 0)
    for (let gap = 3; gap <= 36; gap += 1) {
      const distance = radius + gap + Math.abs(Math.cos(angle)) * halfGap
      const point = { x: distance * Math.cos(angle), y: distance * Math.sin(angle) }
      let clearance = Infinity
      for (const x of [point.x - halfGap, point.x + halfGap]) {
        for (const end of bonds) clearance = Math.min(clearance, distanceToSegment({ x, y: point.y }, end))
        for (const box of obstacles) clearance = Math.min(clearance, Math.hypot(
          Math.max(box.x - x, x - box.x - box.width, 0),
          Math.max(box.y - point.y, point.y - box.y - box.height, 0),
        ))
      }
      const score = 10 * Math.min(0, clearance - radius - 1.6) - gap - index * (skeletal ? 0.25 : 1.1) - towardBond * 3
      if (score > bestScore) {
        bestScore = score
        best = point
      }
      if (clearance >= radius + 1.6) break
    }
  }
  return best
}

function place(element: SVGGraphicsElement, x: number, y: number, scale: number): void {
  // getBBox ignores the previous transform, so repeated paints never accumulate offsets.
  const box = element.getBBox()
  const tx = x - (box.x + box.width / 2) * scale
  const ty = y - (box.y + box.height / 2) * scale
  element.setAttribute('transform', `matrix(${scale},0,0,${scale},${tx},${ty})`)
}

function labelBounds(node: SVGTextElement, svg: SVGSVGElement, origin: Point): Box {
  const box = node.getBBox()
  const matrix = svg.getCTM()!.inverse().multiply(node.getCTM()!)
  const p = new DOMPoint(box.x, box.y).matrixTransform(matrix)
  return { x: p.x - origin.x, y: p.y - origin.y, width: box.width * matrix.a, height: box.height * matrix.d }
}

export function layoutCharges(container: HTMLElement, render: Render, map: ColorOverrideMap, hidden: Set<number>, settings: Record<string, unknown>): void {
  if (!render.ctab) return
  const molecule = render.ctab.molecule
  for (const [id, entry] of render.ctab.atoms) {
    const style = map.atomLabels?.[id]
    const charged = Math.abs(entry.a.charge ?? 0) === 1 && render.options.showCharge !== false
    if (!charged && entry.a.radical !== 2 && !style?.lonePair) continue
    const nodes = entry.visel.paths.map(path => path.node).filter((n): n is SVGTextElement => n instanceof SVGTextElement)
    const sign = charged ? nodes.find(node => /^[+\-−–]$/.test(node.textContent?.trim() ?? '')) : undefined
    const bullet = entry.a.radical === 2 ? entry.visel.paths
      .map(path => (path as unknown as { items?: Array<{ node?: Element }> }).items?.[0]?.node)
      .find((node): node is SVGCircleElement => node instanceof SVGCircleElement) : undefined
    const svg = (sign ?? bullet ?? nodes[0] ?? container.querySelector<SVGElement>(`[data-atom-id="${id}"]`))?.ownerSVGElement
    if (!svg || !svg.getCTM()) continue
    const percent = style?.chargeScale ?? Number(settings.chargeScale ?? 100)
    const factor = isChargeScale(percent) ? percent / 100 : 1
    const origin = Scale.modelToCanvas(entry.a.pp, render.options)
    const scale = render.options.microModeScale
    const circle = !!style?.chargeCircle
    const radius = (circle ? 5.2 : 3.6) * factor
    const obstacles = nodes.filter(n => n !== sign && n.style.opacity !== '0').map(n => labelBounds(n, svg, origin))
    const ends: Point[] = []
    for (const edge of entry.a.neighbors) {
      const half = molecule.halfBonds.get(edge)
      const other = half && molecule.atoms.get(half.end)
      if (other) ends.push({ x: (other.pp.x - entry.a.pp.x) * scale, y: (other.pp.y - entry.a.pp.y) * scale })
    }
    function position(offset: Point | undefined, r: number, gap: number): Point {
      if (!offset) return chargePosition(ends, obstacles, r, gap, hidden.has(id) || !obstacles.length)
      const bounded = limitMarkerOffset(offset)
      return { x: bounded.x * scale, y: bounded.y * scale }
    }
    for (const kind of ['lonePair', 'radical'] as const) {
      const pair = kind === 'lonePair'
      if (pair ? !style?.lonePair : !bullet || sign) continue
      const size = style?.[`${kind}Scale`] ?? Number(settings[kind + 'Scale'] ?? 100)
      const ratio = isChargeScale(size) ? size / 100 : 1
      const r = (pair ? 1.25 : 1.65) * ratio
      const gap = pair ? 2.25 * ratio : 0
      const center = position(style?.[`${kind}Offset`], r + 1.4, gap)
      obstacles.push({ x: center.x - r - gap, y: center.y - r, width: 2 * (r + gap), height: 2 * r })
      const dots = pair ? Array.from(svg.querySelectorAll<SVGCircleElement>(`[data-mark-key^="lone:${id}:"]`)) : [bullet!]
      dots.forEach((dot, index) => {
        const x = origin.x + center.x + (index ? gap : -gap)
        const y = origin.y + center.y
        if (pair) {
          dot.setAttribute('r', String(r))
          dot.setAttribute('cx', String(x))
          dot.setAttribute('cy', String(y))
        } else place(dot, x, y, r / (dot.r.baseVal.value || 1))
        Object.assign(dot.dataset, { electronKind: kind, electronAtom: id, electronScale: size,
          electronX: center.x / scale, electronY: center.y / scale })
      })
    }
    if (!sign) continue
    const halfGap = bullet ? (radius + 3.7 * factor) / 2 : 0
    const center = position(style?.chargeOffset, radius, halfGap)
    const x = origin.x + center.x
    const y = origin.y + center.y
    const fontSize = parseFloat(getComputedStyle(sign).fontSize) || 13
    place(sign, x - halfGap, y, (circle ? 10.5 : 11.5) * factor / fontSize)
    sign.dataset.chargeAtom = String(id)
    sign.dataset.chargeX = String(center.x / scale)
    sign.dataset.chargeY = String(center.y / scale)
    sign.dataset.chargeScale = String(percent)
    sign.dataset.chargeRadius = String(radius)
    if (bullet) {
      place(bullet, x + halfGap, y, 1.55 * factor / (bullet.r.baseVal.value || 1))
      delete bullet.dataset.electronKind
      bullet.dataset.chargeDot = String(id)
    }
  }
}
