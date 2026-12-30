/** @experimental trial. All identifiers are local to one immutable structure. */
export interface TrialStructureRef {
  readonly snapshotId: string
  readonly structureId: string
}

export interface TrialLink {
  readonly itemId: string
  readonly resultIds: readonly string[]
  readonly anchorIds: readonly string[]
  readonly targetIds: readonly string[]
  readonly match: 'exact' | 'group' | 'result-only'
}
export interface TrialLinks extends TrialStructureRef {
  readonly groups: readonly TrialLink[]
}

export interface TrialGraphic extends TrialStructureRef {
  readonly version: number
  readonly svg: string
  readonly style: Readonly<Record<string, string | number | boolean>>
  /** SVG user units, positive X right, positive Y down. xMidYMid meet. */
  readonly viewBox: readonly [number, number, number, number]
  readonly atoms: readonly { id: string; x: number; y: number; radius: number; bounds?: Readonly<{ x: number; y: number; width: number; height: number }> }[]
  readonly bonds: readonly { id: string; from: string; to: string; radius: number }[]
}

export function atomsForItem(links: TrialLinks, itemId: string) {
  return links.groups.find(row => row.itemId === itemId)?.resultIds ?? []
}

export function itemsForAtom(links: TrialLinks, atomId: string) {
  return links.groups.filter(row => row.resultIds.includes(atomId)).map(row => row.itemId)
}

/** Hit test in a viewport with the default SVG aspect ratio. Atoms take precedence. */
export function trialHit(g: TrialGraphic, ref: TrialStructureRef, x: number, y: number, width: number, height: number) {
  if (g.version !== 1 || g.snapshotId !== ref.snapshotId || g.structureId !== ref.structureId) return null
  const [left, top, w, h] = g.viewBox
  if (![x, y, width, height, left, top, w, h].every(Number.isFinite) || Math.min(w, h, width, height) <= 0 ||
      x < 0 || x > width || y < 0 || y > height) return null
  const scale = Math.min(width / w, height / h)
  const px = (x - width / 2) / scale + left + w / 2
  const py = (y - height / 2) / scale + top + h / 2
  let best = Infinity
  let hit: string | null = null
  for (const atom of g.atoms) {
    const d = Math.hypot(px - atom.x, py - atom.y)
    if (d <= atom.radius && d < best) { best = d; hit = atom.id }
  }
  if (hit) return hit
  const atoms = new Map(g.atoms.map(a => [a.id, a]))
  for (const bond of g.bonds) {
    const a = atoms.get(bond.from)
    const b = atoms.get(bond.to)
    if (!a || !b) continue
    const dx = b.x - a.x
    const dy = b.y - a.y
    const t = Math.min(1, Math.max(0, ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy)))
    const d = Math.hypot(px - a.x - t * dx, py - a.y - t * dy)
    if (d <= bond.radius && d < best) { best = d; hit = bond.id }
  }
  return hit
}
