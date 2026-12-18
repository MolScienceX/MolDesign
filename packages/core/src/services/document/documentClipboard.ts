import type { ColorOverrideMap, EntityRef, HighlightData } from '../../ketcher/editorAdapter'
import type { BracketObject } from './graphics'

export interface ClipboardIdMaps {
  atoms: Map<number, number>
  bonds: Map<number, number>
}

interface KetAtom {
  location?: number[]
}

interface KetNode {
  type?: string
  atoms?: KetAtom[]
  $ref?: string
}

/**
 * 平移 KET 里的原子坐标。
 *
 * Ketcher 的 KET 有两种形态，必须都处理：
 * 1. 内联节点：`root.nodes[] = [{ type: 'molecule', atoms: [...] }]`（手写/旧样本常见）；
 * 2. `$ref` 引用：`root.nodes[] = [{ $ref: 'mol0' }]`，真正的分子在顶层 `mol0`。
 *    **Ketcher 3.x 实际输出是第 2 种**——只处理第 1 种会让平移静默失效（粘贴总落在原位）。
 */
export function translateKet(ket: string, dx: number, dy: number): string {
  const parsed = JSON.parse(ket) as Record<string, unknown> & {
    root?: { nodes?: KetNode[] }
  }
  const shift = (node: KetNode | undefined) => {
    if (!node || node.type !== 'molecule') return
    for (const atom of node.atoms ?? []) {
      if (atom.location) atom.location = [atom.location[0] + dx, atom.location[1] + dy, atom.location[2] ?? 0]
    }
  }
  for (const node of parsed.root?.nodes ?? []) {
    shift(node)
    if (typeof node.$ref === 'string') shift(parsed[node.$ref] as KetNode | undefined)
  }
  return JSON.stringify(parsed)
}

export function mapClipboardHighlights(highlights: HighlightData[], maps: ClipboardIdMaps): HighlightData[] {
  return highlights.map((highlight) => ({
    ...highlight,
    atoms: highlight.atoms?.map((id) => maps.atoms.get(id) ?? id),
    bonds: highlight.bonds?.map((id) => maps.bonds.get(id) ?? id),
  }))
}

export function mapClipboardOverrides(overrides: ColorOverrideMap, maps: ClipboardIdMaps): ColorOverrideMap {
  const atomLabels: NonNullable<ColorOverrideMap['atomLabels']> = {}
  const atoms = { ...overrides.atoms }
  const bonds = { ...overrides.bonds }
  const bondWidths = { ...overrides.bondWidths }
  for (const [oldId, newId] of maps.atoms) {
    if (overrides.atomLabels?.[oldId]) atomLabels[newId] = overrides.atomLabels[oldId]
    if (overrides.atoms[oldId]) atoms[newId] = overrides.atoms[oldId]
  }
  for (const [oldId, newId] of maps.bonds) {
    if (overrides.bonds[oldId]) bonds[newId] = overrides.bonds[oldId]
    if (overrides.bondWidths?.[oldId]) bondWidths[newId] = overrides.bondWidths[oldId]
  }
  return { ...overrides, atoms, bonds, bondWidths, ...(overrides.atomLabels && { atomLabels }) }
}

export function translateBrackets(brackets: BracketObject[], dx: number, dy: number): BracketObject[] {
  return brackets.map((bracket) => ({
    ...bracket,
    x1: bracket.x1 + dx,
    y1: bracket.y1 + dy,
    x2: bracket.x2 + dx,
    y2: bracket.y2 + dy,
  }))
}


export function mapSelectionOverrides(overrides: ColorOverrideMap, selection: EntityRef, maps: ClipboardIdMaps): ColorOverrideMap {
  const atomLabels: NonNullable<ColorOverrideMap['atomLabels']> = {}
  const atoms: Record<number, string> = {}
  const bonds: Record<number, string> = {}
  const bondWidths: Record<number, number> = {}
  for (const id of selection.atoms ?? []) {
    const mapped = maps.atoms.get(id)
    if (mapped !== undefined && overrides.atomLabels?.[id]) atomLabels[mapped] = overrides.atomLabels[id]
    if (mapped !== undefined && overrides.atoms[id]) atoms[mapped] = overrides.atoms[id]
  }
  for (const id of selection.bonds ?? []) {
    const mapped = maps.bonds.get(id)
    if (mapped === undefined) continue
    if (overrides.bonds[id]) bonds[mapped] = overrides.bonds[id]
    if (overrides.bondWidths?.[id]) bondWidths[mapped] = overrides.bondWidths[id]
  }
  return { mol: overrides.mol, atoms, bonds, bondWidths, ...(overrides.atomLabels && { atomLabels }) }
}

export function mapSelectionHighlights(highlights: HighlightData[], selection: EntityRef, maps: ClipboardIdMaps): HighlightData[] {
  return highlights.flatMap((highlight) => {
    const selectedAtoms = highlight.atoms?.filter((id) => maps.atoms.has(id)).map((id) => maps.atoms.get(id)!)
    const selectedBonds = highlight.bonds?.filter((id) => maps.bonds.has(id)).map((id) => maps.bonds.get(id)!)
    if (!selectedAtoms?.length && !selectedBonds?.length) return []
    return [{ ...highlight, atoms: selectedAtoms, bonds: selectedBonds }]
  })
}

export function coordinateIdMap(source: Array<{ id: number; x: number; y: number }>, target: Array<{ id: number; x: number; y: number }>): Map<number, number> {
  let best = new Map<number, number>()
  for (const candidate of target) {
    if (source.length === 0) break
    const dx = candidate.x - source[0].x
    const dy = candidate.y - source[0].y
    const result = new Map<number, number>()
    const used = new Set<number>()
    for (const point of source) {
      const match = target.find((item) => !used.has(item.id) && Math.abs(item.x - point.x - dx) < 0.0001 && Math.abs(item.y - point.y - dy) < 0.0001)
      if (match) {
        result.set(point.id, match.id)
        used.add(match.id)
      }
    }
    if (result.size > best.size) best = result
    if (best.size === source.length) break
  }
  return best
}

export function bondIdMapByEndpoints(source: Array<{ id: number; begin: number; end: number }>, target: Array<{ id: number; begin: number; end: number }>, atomMap: Map<number, number>): Map<number, number> {
  const result = new Map<number, number>()
  for (const bond of source) {
    const begin = atomMap.get(bond.begin)
    const end = atomMap.get(bond.end)
    if (begin === undefined || end === undefined) continue
    const match = target.find((candidate) => (candidate.begin === begin && candidate.end === end) || (candidate.begin === end && candidate.end === begin))
    if (match) result.set(bond.id, match.id)
  }
  return result
}

export function bracketsWithinSelection(brackets: BracketObject[], points: Array<{ x: number; y: number }>): BracketObject[] {
  if (points.length === 0) return []
  const minX = Math.min(...points.map((point) => point.x)) - 1
  const maxX = Math.max(...points.map((point) => point.x)) + 1
  const minY = Math.min(...points.map((point) => point.y)) - 1
  const maxY = Math.max(...points.map((point) => point.y)) + 1
  return brackets.filter((bracket) => {
    const x = (bracket.x1 + bracket.x2) / 2
    const y = (bracket.y1 + bracket.y2) / 2
    return x >= minX && x <= maxX && y >= minY && y <= maxY
  })
}
