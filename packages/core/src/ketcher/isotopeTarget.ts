import { Elements, KetSerializer, Pile, type Ketcher, type SGroup, type Struct } from 'ketcher-core'

export interface IsotopeTargetOrigin {
  readonly tabId: string
  readonly documentId: string
  readonly revision: number
  readonly selectionRevision: number
}

export type IsotopeTargetSelection = Readonly<Record<string, readonly number[]>>
type TargetSource = {
  readonly origin: IsotopeTargetOrigin
  readonly selection: IsotopeTargetSelection
}
export type IsotopeTargetResult = TargetSource & ({
  readonly status: 'ready' | 'empty'
  readonly ket: string
  readonly sourceKet: string
  readonly scope: 'document' | 'selection'
  readonly atomIds: readonly number[]
  readonly bondIds: readonly number[]
  readonly componentCount: number
} | {
  readonly status: 'selection-required' | 'partial-selection' | 'multiple-selection' | 'unsupported-selection'
    | 'stale-selection' | 'unsupported-composition' | 'invalid-structure'
  readonly detail: string
  readonly componentCount?: number
})

// A collapsed label is usable only when its explicit backing graph is the actual group.
// No atoms are inferred from the name, and a bare or unresolved R never qualifies.
function isKnownGroup(struct: Struct, group: SGroup): boolean {
  const name = group.data.name
  const size = name === 'Me' ? 1 : name === 'Et' ? 2 : name === 'Ph' ? 6 : 0
  const ids = new Set(group.atoms)
  if (!size || ids.size !== size || group.atoms.length !== size || group.data.query || group.data.queryOp
    || group.atoms.some(id => struct.atoms.get(id)?.label !== 'C')) return false
  const points = group.getAttachmentPoints()
  if (points.length > 1 || points.some(point => !ids.has(point.atomId))) return false
  const inside = new Map(group.atoms.map(id => [id, [] as number[]]))
  let links = 0
  for (const { begin, end, type } of struct.bonds.values()) {
    if (ids.has(begin) && ids.has(end)) {
      inside.get(begin)!.push(type)
      inside.get(end)!.push(type)
    } else if (ids.has(begin) || ids.has(end)) {
      if (++links > 1 || type !== 1 || (points.length && points[0].atomId !== (ids.has(begin) ? begin : end))) return false
    }
  }
  const orders = [...inside.values()].map(types => types.sort().join(','))
  if (name === 'Ph') return orders.every(row => row === '4,4') || orders.every(row => row === '1,2')
  return orders.every(row => row === (name === 'Me' ? '' : '1'))
}

// Remove only verified display wrappers from the calculation copy. Keep sourceKet intact.
function calculationKet(struct: Struct, ket: string): string {
  if (![...struct.sgroups.values()].some(group => group.type === 'SUP')) return ket
  const copy = JSON.parse(ket)
  for (const node of copy.root.nodes) {
    const molecule = node.$ref ? copy[node.$ref] : node
    if (molecule.type !== 'molecule' || !molecule.sgroups) continue
    molecule.sgroups = molecule.sgroups.filter((group: { type: string }) => group.type !== 'SUP')
    if (!molecule.sgroups.length) delete molecule.sgroups
  }
  return JSON.stringify(copy)
}

function unsupportedComposition(struct: Struct, basic = false): string | undefined {
  if (struct.isReaction || struct.rxnArrows.size || struct.rxnPluses.size || struct.multitailArrows.size
    || [...struct.atoms.values()].some((atom) => atom.aam || atom.invRet || atom.exactChangeFlag)
    || [...struct.bonds.values()].some((bond) => bond.reactingCenterStatus)) return 'reaction'
  if (struct.rgroups.size || struct.rgroupAttachmentPoints.size || [...struct.functionalGroups.values()].some(group =>
    !basic || struct.sgroups.get(group.relatedSGroupId)?.type !== 'SUP')) return 'variable-composition'
  for (const atom of struct.atoms.values()) {
    if (atom.isQuery() || atom.rglabel || (!Elements.get(atom.label) && !['D', 'T'].includes(atom.label))) return 'query-features'
    if (atom.alias || atom.attachmentPoints || (atom.radical && !(basic && atom.radical === 2))) return 'unsupported-atom'
  }
  for (const bond of struct.bonds.values()) {
    if (![1, 2, 3, 4].includes(bond.type) || bond.customQuery || bond.topology) return 'query-features'
  }
  for (const group of struct.sgroups.values()) {
    if (basic && group.type === 'SUP' && isKnownGroup(struct, group)) continue
    if (!['DAT', 'GEN'].includes(group.type) || group.data.query || group.data.queryOp
      || group.getAttachmentPoints().length) return 'variable-composition'
  }
  return undefined
}

export function getIsotopeTarget(
  editor: Pick<Ketcher['editor'], 'struct' | 'selection'>,
  origin: IsotopeTargetOrigin,
  validation: 'document' | 'selected-molecule' = 'document',
): IsotopeTargetResult {
  let source: TargetSource = { origin: { ...origin }, selection: {} }
  try {
    const struct = editor.struct()
    const raw = editor.selection() ?? {}
    const selection: Record<string, number[]> = {}
    for (const [key, ids] of Object.entries(raw)) {
      if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id < 0)) {
        return { ...source, status: 'stale-selection', detail: 'Invalid selection IDs' }
      }
      selection[key] = [...ids]
    }
    source = { ...source, selection }
    // The properties dialog can target a complete molecule on a mixed sheet.
    // Keep strict document checks for callers requesting a whole-document audit.
    const local = validation === 'selected-molecule' && Boolean(selection.atoms?.length || selection.bonds?.length)
    const unsupported = local ? undefined : unsupportedComposition(struct, validation === 'selected-molecule')
    if (unsupported) return { ...source, status: 'unsupported-composition', detail: unsupported }

    const adjacency = new Map([...struct.atoms.keys()].map((id) => [id, [] as number[]]))
    for (const bond of struct.bonds.values()) {
      if (!adjacency.has(bond.begin) || !adjacency.has(bond.end) || bond.begin === bond.end) {
        return { ...source, status: 'invalid-structure', detail: 'Invalid bond endpoints' }
      }
      adjacency.get(bond.begin)!.push(bond.end)
      adjacency.get(bond.end)!.push(bond.begin)
    }
    const components: Set<number>[] = []
    const membership = new Map<number, number>()
    for (const id of adjacency.keys()) {
      if (membership.has(id)) continue
      const atoms = new Set<number>([id])
      const pending = [id]
      membership.set(id, components.length)
      while (pending.length) {
        for (const neighbor of adjacency.get(pending.pop()!)!) {
          if (membership.has(neighbor)) continue
          membership.set(neighbor, components.length)
          atoms.add(neighbor)
          pending.push(neighbor)
        }
      }
      components.push(atoms)
    }
    const componentCount = components.length
    for (const group of struct.sgroups.values()) {
      if (group.atoms.some((id) => !membership.has(id)) || group.atoms.length === 0
        || new Set(group.atoms.map((id) => membership.get(id))).size !== 1) {
        return { ...source, status: 'unsupported-composition', detail: 'A chemical group spans components or has unresolved membership', componentCount }
      }
    }
    const selectedAtoms = new Set(selection.atoms ?? [])
    const selectedBonds = new Set(selection.bonds ?? [])
    if ([...selectedAtoms].some((id) => !struct.atoms.has(id)) || [...selectedBonds].some((id) => !struct.bonds.has(id))) {
      return { ...source, status: 'stale-selection', detail: 'Selection IDs do not belong to the captured structure', componentCount }
    }
    for (const [key, ids] of Object.entries(selection)) {
      if (key === 'atoms' || key === 'bonds' || ids.length === 0) continue
      if (!['frags', 'enhancedFlags', 'sgroups', 'sgroupData'].includes(key)) {
        return { ...source, status: 'unsupported-selection', detail: 'Selection contains non-molecular objects', componentCount }
      }
      for (const id of ids) {
        const fragment = key === 'frags' || key === 'enhancedFlags'
        const members = fragment
          ? struct.frags.has(id) ? [...struct.atoms.entries()].filter(([, atom]) => atom.fragment === id).map(([atomId]) => atomId) : undefined
          : struct.sgroups.get(id)?.atoms
        if (!members?.length) {
          return { ...source, status: 'stale-selection', detail: 'Selection metadata does not belong to the captured structure', componentCount }
        }
        // Ketcher adds fragment flags automatically; they must never expand the raw atom selection.
        if (members.some((atomId) => !selectedAtoms.has(atomId)) || (key === 'sgroupData' && struct.sgroups.get(id)?.type !== 'DAT')) {
          return { ...source, status: 'unsupported-selection', detail: 'Selection metadata includes atoms outside the raw selection', componentCount }
        }
      }
    }
    const hasSelection = selectedAtoms.size > 0 || selectedBonds.size > 0
    if (!hasSelection && componentCount > 1) {
      return { ...source, status: 'selection-required', detail: 'Select one complete molecule', componentCount }
    }
    const touched = new Set([...selectedAtoms].map((id) => membership.get(id)!))
    for (const id of selectedBonds) {
      const bond = struct.bonds.get(id)!
      touched.add(membership.get(bond.begin)!)
      touched.add(membership.get(bond.end)!)
    }
    if (touched.size > 1) {
      return { ...source, status: 'multiple-selection', detail: 'Select only one complete molecule', componentCount }
    }
    const atoms = components[hasSelection ? [...touched][0] : 0] ?? new Set<number>()
    const bonds = [...struct.bonds.entries()].filter(([, bond]) => atoms.has(bond.begin) && atoms.has(bond.end)).map(([id]) => id)
    // Rectangle selection of a contracted Me can report the complete fragment and
    // all its atoms but no bond collection. Never accept a missing atom or a partial bond list.
    const contractedMe = local && !selectedBonds.size && selection.enhancedFlags?.some(id =>
      [...atoms].every(atom => struct.atoms.get(atom)?.fragment === id)) &&
      [...struct.sgroups.values()].some(group => group.type === 'SUP' && !group.data.expanded &&
        group.data.name === 'Me' && atoms.has(group.atoms[0]) && isKnownGroup(struct, group))
    if (hasSelection && (selectedAtoms.size !== atoms.size || (!contractedMe && bonds.some((id) => !selectedBonds.has(id))))) {
      return { ...source, status: 'partial-selection', detail: 'Every atom and bond of the molecule must already be selected', componentCount }
    }
    const serializer = new KetSerializer()
    const sourceKet = serializer.serialize(struct)
    if (!hasSelection) {
      return { ...source, status: componentCount ? 'ready' : 'empty', ket: calculationKet(struct, sourceKet), sourceKet,
        scope: 'document', atomIds: [...atoms], bondIds: bonds, componentCount }
    }
    const atomMap = new Map<number, number>()
    const bondMap = new Map<number, number>()
    // Clone only after checking the raw selection; its ID maps are not serialized KET array indices.
    const subset = struct.clone(new Pile(atoms), new Pile(bonds), true, atomMap,
      new Pile(), new Pile(), new Pile(), new Pile(), new Pile(), bondMap)
    if (atomMap.size !== atoms.size || bondMap.size !== bonds.length) {
      return { ...source, status: 'invalid-structure', detail: 'Subset identity mapping is incomplete', componentCount }
    }
    if (local) {
      const reason = unsupportedComposition(subset, true)
      if (reason) return { ...source, status: 'unsupported-composition', detail: reason, componentCount }
    }
    return { ...source, status: 'ready', ket: calculationKet(subset, serializer.serialize(subset)), sourceKet,
      scope: 'selection', atomIds: [...atoms], bondIds: bonds, componentCount }
  } catch (error) {
    return { ...source, status: 'invalid-structure', detail: error instanceof Error ? error.message : String(error) }
  }
}
