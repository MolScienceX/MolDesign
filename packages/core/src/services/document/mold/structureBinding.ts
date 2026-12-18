import { isRecord } from './manifest'
import { sha256Hex } from './sha256'
import type { PluginDataDescriptor } from './pluginData'

import type { MoleculeBinding } from '../../../../../plugin-sdk/src/geometry'
export type { MoleculeBinding } from '../../../../../plugin-sdk/src/geometry'

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => isRecord(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map((name) => [name, entry[name]]))
    : entry)
}

function withoutColor(value: Record<string, unknown>) {
  const { color: _color, ...rest } = value
  return rest
}

function moleculeSignature(molecule: Record<string, unknown>) {
  const { atoms, bonds } = molecule
  if (molecule.type !== 'molecule' || !Array.isArray(atoms) || !atoms.length ||
      (bonds !== undefined && (!Array.isArray(bonds) || !bonds.every(isRecord)))) return null
  // Keep relative geometry: wedge orientation and double-bond geometry can carry stereochemistry.
  const origin: unknown = atoms[0]?.location
  if (!Array.isArray(origin) || !origin.every(Number.isFinite) || origin.length < 2) return null
  const relativeAtoms = []
  for (const atom of atoms) {
    if (!isRecord(atom) || !Array.isArray(atom.location) || atom.location.length !== origin.length ||
        !atom.location.every(Number.isFinite)) return null
    relativeAtoms.push({ ...withoutColor(atom), location: atom.location.map((n: number, i: number) =>
      Number((n - origin[i]).toFixed(6))) })
  }
  // Ketcher positions the drawn stereo legend anew when it centers the canvas on open.
  const { stereoFlagPosition: _legend, ...chemicalFields } = withoutColor(molecule)
  const serialized = canonicalJson({ ...chemicalFields, atoms: relativeAtoms, bonds: bonds?.map(withoutColor) })
  // Cross-referenced substructures need an independent binding algorithm.
  if (serialized.includes('"$ref":')) return null
  return sha256Hex(new TextEncoder().encode(serialized))
}

/** Index once per canvas, even if multiple plugins bind to the same molecule. */
function moleculeIndex(ket: string) {
  const byRef = new Map<string, { digest: string; count: number }>()
  const multiplicity = new Map<string, number>()
  try {
    const source: unknown = JSON.parse(ket)
    if (!isRecord(source) || !isRecord(source.root) || !Array.isArray(source.root.nodes) ||
        (source.root.connections !== undefined && (!Array.isArray(source.root.connections) || source.root.connections.length))) return byRef
    for (const node of source.root.nodes) {
      if (!isRecord(node)) continue
      const ref = node.$ref
      const molecule = typeof ref === 'string' ? source[ref] : node
      if (!isRecord(molecule) || !Array.isArray(molecule.atoms)) continue
      const digest = moleculeSignature(molecule)
      if (!digest) continue
      multiplicity.set(digest, (multiplicity.get(digest) ?? 0) + 1)
      if (typeof ref === 'string') byRef.set(ref, { digest, count: molecule.atoms.length })
    }
    for (const [ref, { digest }] of byRef) {
      if (multiplicity.get(digest) !== 1) byRef.delete(ref)
    }
  } catch {
    // Uninterpretable binding information affects the calculation, never preservation of the file.
    byRef.clear()
  }
  return byRef
}

function validAtomIds(value: unknown, count: number): value is string[] {
  return Array.isArray(value) && value.length === count && value.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(value).size === count
}

export function createMoleculeBinding(ket: string, moleculeRef: string, atomIds: string[]): MoleculeBinding | null {
  const molecule = moleculeIndex(ket).get(moleculeRef)
  if (!molecule || !validAtomIds(atomIds, molecule.count)) return null
  return { algorithm: 'ket-molecule-v1', moleculeRef, atomIds: [...atomIds], sha256: molecule.digest }
}

export function verifyMoleculeBindings(ket: string) {
  const molecules = moleculeIndex(ket)
  return (binding: unknown): boolean => {
    if (!isRecord(binding) || binding.algorithm !== 'ket-molecule-v1' || typeof binding.moleculeRef !== 'string') return false
    const entry = molecules.get(binding.moleculeRef)
    return !!entry && entry.digest === binding.sha256 && validAtomIds(binding.atomIds, entry.count)
  }
}

export function requireCurrentMolecule(ket: string, descriptor: PluginDataDescriptor): void {
  if (!verifyMoleculeBindings(ket)(descriptor.binding)) {
    throw new Error(`插件 ${descriptor.id} 的原子对应关系待复核，请重新确认构象后再导出计算输入。`)
  }
}
