import type { TrialMolecule } from '../../../plugin-sdk/src'
import type { NmrTrialResult } from './officialNmr'

function requireBinding(ok: boolean): asserts ok {
  if (!ok) throw new Error('Invalid NMR result binding')
}

// Read element and bond records independently of the provider. Never derive
// target atom numbers from the position of an atom in the result structure.
function readStructure(mol: string) {
  const rows = mol.split(/\r?\n/)
  const atoms = Number(rows[3]?.slice(0, 3))
  const bonds = Number(rows[3]?.slice(3, 6))
  requireBinding(rows[3]?.endsWith('V2000') && Number.isInteger(atoms) && atoms > 0 &&
    Number.isInteger(bonds) && bonds >= 0 && rows.length > 4 + atoms + bonds)
  const elements = rows.slice(4, 4 + atoms).map(row => row.slice(31, 34).trim())
  requireBinding(elements.every(Boolean))
  const neighbors = elements.map(() => new Map<number, number>())
  for (const row of rows.slice(4 + atoms, 4 + atoms + bonds)) {
    const a = Number(row.slice(0, 3)) - 1
    const b = Number(row.slice(3, 6)) - 1
    const order = Number(row.slice(6, 9))
    requireBinding(!!neighbors[a] && !!neighbors[b] && a !== b && !neighbors[a].has(b))
    neighbors[a].set(b, order)
    neighbors[b].set(a, order)
  }
  return { elements, neighbors }
}

function sameSet(ids: readonly string[], expected: Set<string>) {
  return ids.length === expected.size && new Set(ids).size === ids.length && ids.every(id => expected.has(id))
}

export function checkNmrBinding(target: TrialMolecule, { prediction, links }: Pick<NmrTrialResult, 'prediction' | 'links'>) {
  requireBinding(links.snapshotId === target.snapshotId && links.structureId === 'result-' + prediction.nucleus &&
    links.groups.length === prediction.signals.length)
  const input = readStructure(target.mol)
  const output = readStructure(prediction.displayMolfile)
  const ids = new Map(target.atomIds.map((id, i) => [id, input.elements[i]]))
  requireBinding(ids.size === input.elements.length && target.atomIds.length === ids.size)
  const seen = new Set<string>()
  for (const [index, group] of links.groups.entries()) {
    const signal = prediction.signals[index]
    requireBinding(group.itemId === signal.id && !seen.has(signal.id) && signal.integral > 0 &&
      signal.integral === signal.atomIndices.length && new Set(signal.atomIndices).size === signal.integral)
    seen.add(signal.id)
    const anchors = new Set<number>()
    for (const atom of signal.atomIndices) {
      requireBinding(Number.isInteger(atom))
      if (prediction.nucleus === '13C') {
        requireBinding(output.elements[atom] === 'C')
        anchors.add(atom)
      } else {
        requireBinding(output.elements[atom] === 'H' && output.neighbors[atom].size === 1)
        const [[heavy, order]] = output.neighbors[atom]
        requireBinding(order === 1 && output.elements[heavy] !== 'H')
        anchors.add(heavy)
      }
    }
    requireBinding(sameSet(group.resultIds, new Set(signal.atomIndices.map(i => 'r' + i))) &&
      sameSet(group.anchorIds, new Set([...anchors].map(i => 'r' + i))))
    if (group.match === 'result-only') {
      requireBinding(group.targetIds.length === 0)
      continue
    }
    // Compare multisets, not pairs: a symmetric group has no justified ordering.
    requireBinding(group.match === (anchors.size === 1 ? 'exact' : 'group') &&
      group.targetIds.length === anchors.size && new Set(group.targetIds).size === anchors.size &&
      group.targetIds.every(id => ids.has(id)))
    const actual = group.targetIds.map(id => ids.get(id)).sort()
    const expected = [...anchors].map(i => output.elements[i]).sort()
    requireBinding(actual.every((element, i) => element === expected[i]))
  }
}
