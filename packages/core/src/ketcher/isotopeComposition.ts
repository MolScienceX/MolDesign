import type { Ketcher } from 'ketcher-core'
import type { MolecularComposition } from '../services/check/isotopeDistribution'

export type IsotopeCompositionService = Pick<Ketcher['structService'], 'check' | 'calculate' | 'toggleExplicitHydrogens'>
export type CompositionReason = 'invalid-ket' | 'query-features' | 'variable-composition' | 'reaction'
  | 'unsupported-node' | 'unsupported-atom' | 'multiple-components' | 'invalid-valence'
  | 'engine-error' | 'composition-mismatch' | 'hydrogen-count-unresolved'

export type IsotopeCompositionResult = (Extract<MolecularComposition, { kind: 'known' }> & {
  hydrogens: { implicit: number; explicit: number; fixed: number }
}) | {
  kind: 'unknown'
  reason: CompositionReason
  detail: string
  componentCount?: number
}

type JsonObject = Record<string, unknown>
type FixedAtom = { element: string; massNumber: number; count: number }
type GraphCounts = {
  elements: Record<string, number>
  fixedIsotopes: FixedAtom[]
  charge: number
  atomCount: number
  implicitSpecified: number
  doublets: string[]
}

class CompositionIssue extends Error {
  constructor(readonly reason: CompositionReason, detail: string, readonly componentCount?: number) {
    super(detail)
  }
}

function reject(reason: CompositionReason, detail: string): never {
  throw new CompositionIssue(reason, detail)
}

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function countGraph(ket: string): GraphCounts {
  let document: unknown
  try { document = JSON.parse(ket) } catch { return reject('invalid-ket', 'KET is not valid JSON') }
  if (!object(document) || !object(document.root) || !Array.isArray(document.root.nodes)) {
    return reject('invalid-ket', 'Expected a KET root.nodes array')
  }
  if (document.ket_version !== undefined && document.ket_version !== '2.0.0') {
    return reject('unsupported-node', 'Unverified KET version')
  }
  if (Object.entries(document.root).some(([key, value]) => key !== 'nodes'
    && !(['connections', 'templates'].includes(key) && Array.isArray(value) && value.length === 0))) {
    return reject('unsupported-node', 'Root metadata or connections require separate interpretation')
  }
  const elements: Record<string, number> = {}
  const fixed = new Map<string, FixedAtom>()
  const references = new Set<string>()
  const doublets: string[] = []
  let charge = 0
  let atomCount = 0
  let componentCount = 0
  let implicitSpecified = 0
  for (const entry of document.root.nodes) {
    if (!object(entry)) return reject('invalid-ket', 'Invalid root node')
    let node = entry
    if ('$ref' in entry) {
      if (typeof entry.$ref !== 'string' || references.has(entry.$ref) || !object(document[entry.$ref])) {
        return reject('invalid-ket', 'Missing or repeated root reference')
      }
      references.add(entry.$ref)
      node = document[entry.$ref] as JsonObject
    }
    if (node.type === 'arrow' || node.type === 'multi-tailed-arrow' || node.type === 'plus') {
      return reject('reaction', 'Reaction composition is not a single molecule')
    }
    if (node.type === 'text' || node.type === 'simpleObject' || node.type === 'image') continue
    if (node.type !== 'molecule') return reject('unsupported-node', `Unsupported node: ${String(node.type)}`)
    if (!Array.isArray(node.atoms) || (node.bonds !== undefined && !Array.isArray(node.bonds))) {
      return reject('invalid-ket', 'Molecule atoms/bonds must be arrays')
    }
    if (node.sgroups !== undefined && (!Array.isArray(node.sgroups)
      || node.sgroups.some((group) => !object(group) || (group.type !== 'DAT' && group.type !== 'GEN')))) {
      return reject('variable-composition', 'Abbreviations and repeating or unsupported S-groups require separate interpretation')
    }
    const adjacency = node.atoms.map(() => [] as number[])
    for (const atom of node.atoms) {
      if (!object(atom)) return reject('invalid-ket', 'Invalid atom')
      if (atom.type || ['elements', 'notList', '$refs', 'queryProperties', 'hCount', 'ringBondCount',
        'substitutionCount', 'unsaturatedAtom'].some((key) => atom[key] !== undefined && atom[key] !== null)) {
        return reject('query-features', 'Query atoms or variable atom labels do not define a composition')
      }
      if (atom.alias || atom.attachmentPoints || (atom.radical != null && atom.radical !== 0 && atom.radical !== 2)) {
        return reject('unsupported-atom', 'Unsupported alias, attachment point or radical state')
      }
      if (typeof atom.label !== 'string' || !/^[A-Z][a-z]?$/.test(atom.label)) {
        return reject('query-features', 'An atom does not have a definite element label')
      }
      const element = atom.label === 'D' || atom.label === 'T' ? 'H' : atom.label
      const labelIsotope = atom.label === 'D' ? 2 : atom.label === 'T' ? 3 : 0
      const isotope = atom.isotope ?? 0
      if (!Number.isSafeInteger(isotope) || (isotope as number) < 0 || (labelIsotope && isotope && isotope !== labelIsotope)) {
        return reject('invalid-ket', 'Invalid or contradictory isotope label')
      }
      const massNumber = labelIsotope || isotope as number
      const atomCharge = atom.charge ?? 0
      if (!Number.isSafeInteger(atomCharge)) return reject('invalid-ket', 'Invalid formal charge')
      // Atom indices can change when hydrogens are expanded. Compare the marked species as a multiset.
      if (atom.radical === 2) doublets.push(`${element}:${massNumber}:${atomCharge}`)
      charge += atomCharge as number
      if (!Number.isSafeInteger(charge)) return reject('invalid-ket', 'Formal charge is out of range')
      if (atom.implicitHCount !== undefined && atom.implicitHCount !== null) {
        if (!Number.isSafeInteger(atom.implicitHCount) || (atom.implicitHCount as number) < 0) {
          return reject('invalid-ket', 'Invalid implicit hydrogen annotation')
        }
        implicitSpecified += atom.implicitHCount as number
      }
      if (massNumber) {
        const key = `${element}-${massNumber}`
        const value = fixed.get(key) ?? { element, massNumber, count: 0 }
        value.count += 1
        fixed.set(key, value)
      } else elements[element] = (elements[element] ?? 0) + 1
      atomCount += 1
    }
    for (const bond of (node.bonds ?? []) as unknown[]) {
      if (!object(bond) || !Array.isArray(bond.atoms) || bond.atoms.length !== 2
        || bond.atoms.some((id) => !Number.isSafeInteger(id) || id < 0 || id >= adjacency.length)
        || bond.atoms[0] === bond.atoms[1]) {
        return reject('invalid-ket', 'Invalid bond endpoints')
      }
      if (![1, 2, 3, 4].includes(bond.type as number) || bond.customQuery || bond.topology) {
        return reject('query-features', 'Query or unsupported bond type')
      }
      const [a, b] = bond.atoms as number[]
      adjacency[a].push(b)
      adjacency[b].push(a)
    }
    const visited = new Set<number>()
    for (let start = 0; start < adjacency.length; start += 1) {
      if (visited.has(start)) continue
      componentCount += 1
      const pending = [start]
      visited.add(start)
      while (pending.length) {
        for (const neighbor of adjacency[pending.pop()!]) {
          if (!visited.has(neighbor)) { visited.add(neighbor); pending.push(neighbor) }
        }
      }
    }
  }
  if (Object.keys(document).some((key) => key !== 'root' && key !== 'ket_version' && !references.has(key))) {
    return reject('unsupported-node', 'Unreferenced definitions, templates or variable groups require separate interpretation')
  }
  if (componentCount > 1) {
    throw new CompositionIssue('multiple-components', 'Disconnected components are not combined into one molecule', componentCount)
  }
  return { elements, fixedIsotopes: [...fixed.values()].sort((a, b) => a.element.localeCompare(b.element) || a.massNumber - b.massNumber),
    charge, atomCount, implicitSpecified, doublets: doublets.sort() }
}

function totalElements(graph: GraphCounts): Record<string, number> {
  const counts = { ...graph.elements }
  for (const atom of graph.fixedIsotopes) counts[atom.element] = (counts[atom.element] ?? 0) + atom.count
  return counts
}

function formulaCounts(gross: unknown): Record<string, number> {
  if (typeof gross !== 'string') return reject('composition-mismatch', 'Engine did not return a molecular formula')
  const compact = gross.replace(/\s/g, '')
  const counts: Record<string, number> = {}
  let consumed = ''
  for (const match of compact.matchAll(/([A-Z][a-z]?)([1-9][0-9]*)?/g)) {
    const count = match[2] === undefined ? 1 : Number(match[2])
    if (!Number.isSafeInteger(count) || counts[match[1]] !== undefined) {
      return reject('composition-mismatch', 'Engine formula contains invalid or repeated element counts')
    }
    counts[match[1]] = count
    consumed += match[0]
  }
  if (!compact || consumed !== compact) return reject('composition-mismatch', 'Engine formula is not a single elementary formula')
  return counts
}

function sameHeavyAtoms(left: Record<string, number>, right: Record<string, number>): boolean {
  return [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .every((element) => element === 'H' || (left[element] ?? 0) === (right[element] ?? 0))
}

export async function getIsotopeComposition(ket: string, service: IsotopeCompositionService): Promise<IsotopeCompositionResult> {
  try {
    const original = countGraph(ket)
    const explicit = original.elements.H ?? 0
    const fixed = original.fixedIsotopes.filter((atom) => atom.element === 'H').reduce((sum, atom) => sum + atom.count, 0)
    if (original.atomCount === 0) return { kind: 'known', charge: 0, elements: {}, hydrogens: { explicit: 0, implicit: 0, fixed: 0 } }
    const checks = await service.check({ struct: ket, types: ['query', 'pseudoatoms', 'rgroups', 'valence', 'radicals'] })
    if (!object(checks) || Object.values(checks).some((detail) => typeof detail !== 'string')) {
      return reject('engine-error', 'Invalid structure-check response')
    }
    for (const [type, detail] of Object.entries(checks)) {
      if (!detail) continue
      // Indigo reports the presence of radicals even for a valid molecule. Other checks still apply.
      if (type === 'radicals' && original.doublets.length) continue
      return { kind: 'unknown', reason: type === 'valence' ? 'invalid-valence' : 'query-features', detail: `${type}: ${detail}` }
    }
    const properties = await service.calculate({ struct: ket, properties: ['gross'] }, { 'gross-formula-add-isotopes': false })
    const formula = formulaCounts(properties.gross)
    if (!sameHeavyAtoms(totalElements(original), formula)) {
      return reject('composition-mismatch', 'KET heavy atoms do not match the engine formula')
    }
    const totalHydrogens = formula.H ?? 0
    if (totalHydrogens < explicit + fixed + original.implicitSpecified) {
      return reject('composition-mismatch', 'Engine hydrogen total contradicts the KET atoms or annotations')
    }
    let expanded = original
    let candidate = ket
    // The public standalone method ignores mode; accept a toggle only after verifying complete atom counts.
    for (let attempt = 0; (expanded.elements.H ?? 0) + fixed !== totalHydrogens && attempt < 2; attempt += 1) {
      const result = await service.toggleExplicitHydrogens({ struct: candidate,
        output_format: 'chemical/x-indigo-ket' as Parameters<IsotopeCompositionService['toggleExplicitHydrogens']>[0]['output_format'], mode: 'auto' })
      candidate = result.struct
      expanded = countGraph(candidate)
      if (expanded.charge !== original.charge || !sameHeavyAtoms(expanded.elements, original.elements)
        || JSON.stringify(expanded.doublets) !== JSON.stringify(original.doublets)
        || JSON.stringify(expanded.fixedIsotopes) !== JSON.stringify(original.fixedIsotopes)) {
        return reject('composition-mismatch', 'Hydrogen conversion changed heavy atoms, fixed isotopes, radical states or charge')
      }
    }
    if ((expanded.elements.H ?? 0) + fixed !== totalHydrogens || expanded.implicitSpecified !== 0) {
      return reject('hydrogen-count-unresolved', 'Public hydrogen conversion did not produce a verified complete explicit graph')
    }
    return { kind: 'known', charge: original.charge, elements: expanded.elements, fixedIsotopes: original.fixedIsotopes,
      hydrogens: { explicit, fixed, implicit: totalHydrogens - explicit - fixed } }
  } catch (error) {
    if (error instanceof CompositionIssue) {
      return { kind: 'unknown', reason: error.reason, detail: error.message,
        ...(error.componentCount === undefined ? {} : { componentCount: error.componentCount }) }
    }
    return { kind: 'unknown', reason: 'engine-error', detail: error instanceof Error ? error.message : String(error) }
  }
}
