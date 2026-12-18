import { KetSerializer, type Struct } from '../../ketcher'
import type { ColorOverrideMap, HighlightData } from '../../ketcher/editorAdapter'

export interface IdMaps {
  atoms: Map<number, number>
  bonds: Map<number, number>
}

export interface AlignedPresentation {
  overrides: ColorOverrideMap
  highlights: HighlightData[]
}

function neighborLabels(struct: Struct): Map<number, string> {
  const neighbors = new Map<number, string[]>()
  for (const id of struct.atoms.keys()) neighbors.set(id, [])
  for (const { begin, end } of struct.bonds.values()) {
    const first = struct.atoms.get(begin)
    const second = struct.atoms.get(end)
    if (!first || !second) continue
    neighbors.get(begin)?.push(second.label)
    neighbors.get(end)?.push(first.label)
  }
  return new Map([...neighbors].map(([id, labels]) => [id, labels.sort().join('|')]))
}

function atomKey(label: string, x: number, y: number): string {
  return `${label}|${x}|${y}`
}

function endpoints(begin: number, end: number): string {
  return `${Math.min(begin, end)}-${Math.max(begin, end)}`
}

export function buildStructIdMap(from: Struct, to: Struct): IdMaps & { unmatchedAtoms: number; unmatchedBonds: number } {
  const cells = new Map<string, number[]>()
  for (const [id, atom] of to.atoms) {
    const key = atomKey(atom.label, Math.round(atom.pp.x * 1000), Math.round(atom.pp.y * 1000))
    const ids = cells.get(key)
    if (ids) ids.push(id)
    else cells.set(key, [id])
  }
  const atoms = new Map<number, number>()
  const used = new Set<number>()
  let fromNeighbors: Map<number, string> | undefined
  let toNeighbors: Map<number, string> | undefined
  const candidatesAt = (label: string, x: number, y: number) => (cells.get(atomKey(label, x, y)) ?? []).filter((id) => !used.has(id))

  for (const [id, atom] of from.atoms) {
    const x = Math.round(atom.pp.x * 1000)
    const y = Math.round(atom.pp.y * 1000)
    let candidates = candidatesAt(atom.label, x, y)
    if (candidates.length === 0) {
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          if (dx || dy) candidates.push(...candidatesAt(atom.label, x + dx, y + dy))
        }
      }
    }
    if (candidates.length > 1) {
      fromNeighbors ??= neighborLabels(from)
      toNeighbors ??= neighborLabels(to)
      candidates = candidates.filter((candidate) => toNeighbors!.get(candidate) === fromNeighbors!.get(id))
    }
    if (candidates.length !== 1) continue
    atoms.set(id, candidates[0])
    used.add(candidates[0])
  }

  const targetBonds = new Map<string, number>()
  for (const [id, { begin, end }] of to.bonds) targetBonds.set(endpoints(begin, end), id)
  const bonds = new Map<number, number>()
  for (const [id, { begin, end }] of from.bonds) {
    const first = atoms.get(begin)
    const second = atoms.get(end)
    if (first === undefined || second === undefined) continue
    const target = targetBonds.get(endpoints(first, second))
    if (target !== undefined) bonds.set(id, target)
  }

  return { atoms, bonds, unmatchedAtoms: from.atoms.size - atoms.size, unmatchedBonds: from.bonds.size - bonds.size }
}

export function remapPresentation(presentation: AlignedPresentation, maps: IdMaps): AlignedPresentation & { dropped: number } {
  let dropped = 0
  function remapRecord<T>(values: Record<number, T>, ids: Map<number, number>): Record<number, T> {
    const result: Record<number, T> = {}
    for (const [key, value] of Object.entries(values)) {
      const id = ids.get(Number(key))
      if (id === undefined) dropped++
      else result[id] = value
    }
    return result
  }

  const source = presentation.overrides
  const overrides: ColorOverrideMap = {
    mol: source.mol,
    atoms: remapRecord(source.atoms, maps.atoms),
    bonds: remapRecord(source.bonds, maps.bonds),
  }
  if (source.atomLabels) overrides.atomLabels = remapRecord(source.atomLabels, maps.atoms)
  if (source.bondWidths) overrides.bondWidths = remapRecord(source.bondWidths, maps.bonds)

  const highlights: HighlightData[] = []
  for (const highlight of presentation.highlights) {
    const atoms = highlight.atoms?.map((id) => maps.atoms.get(id))
    const bonds = highlight.bonds?.map((id) => maps.bonds.get(id))
    if (atoms?.some((id) => id === undefined) || bonds?.some((id) => id === undefined)) {
      dropped++
      continue
    }
    highlights.push({ ...highlight, atoms: atoms as number[] | undefined, bonds: bonds as number[] | undefined })
  }
  return { overrides, highlights, dropped }
}

export function alignToKet(editorStruct: Struct, ket: string, presentation: AlignedPresentation): AlignedPresentation & { dropped: number } {
  return remapPresentation(presentation, buildStructIdMap(editorStruct, new KetSerializer().deserialize(ket)))
}

export function alignFromKet(ket: string, editorStruct: Struct, presentation: AlignedPresentation): AlignedPresentation & { dropped: number } {
  // A damaged container can reopen from its MOL/RXN fallback. Its KET-indexed styling cannot be recovered from that payload.
  if (!ket.trimStart().startsWith('{')) return remapPresentation(presentation, { atoms: new Map(), bonds: new Map() })
  return remapPresentation(presentation, buildStructIdMap(new KetSerializer().deserialize(ket), editorStruct))
}
