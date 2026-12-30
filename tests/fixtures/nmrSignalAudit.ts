import type { NmrPrediction } from '../../packages/MolSpect-NMR-offline/src/types'

// Test oracle limited to the three small, neutral C/O reference structures.
// All indices are zero based. No coordinates, names or original drawing IDs are used.
interface Skeleton {
  atoms: string[]
  bonds: number[][] // [a, b, order]
}

function readResult(mol: string): Skeleton {
  const rows = mol.split(/\r?\n/)
  if (!rows[3]?.endsWith('V2000')) throw new Error('Expected V2000')
  const count = Number(rows[3].slice(0, 3))
  const edges = Number(rows[3].slice(3, 6))
  const atoms = rows.slice(4, 4 + count).map(row => row.slice(31, 34).trim())
  const bonds = rows.slice(4 + count, 4 + count + edges).map(row =>
    [Number(row.slice(0, 3)) - 1, Number(row.slice(3, 6)) - 1, Number(row.slice(6, 9))])
  if (atoms.length !== count || bonds.length !== edges || atoms.some(label => !['C', 'O', 'H'].includes(label))
    || bonds.some(([a, b, order]) => !atoms[a] || !atoms[b] || a === b || ![1, 2].includes(order))) {
    throw new Error('Unexpected reference structure')
  }
  return { atoms, bonds }
}

// In the two ring fixtures, the two alternating drawings of the same benzene
// ring must admit the same reflections. Check alternation before treating the
// six ring bonds as equivalent. Other bonds keep their original orders.
function referenceBonds(s: Skeleton): Skeleton {
  const carbons = s.atoms.flatMap((label, id) => label === 'C' ? [id] : [])
  const ring = s.bonds.filter(([a, b]) => s.atoms[a] === 'C' && s.atoms[b] === 'C')
  if (carbons.length !== 6 || ring.length !== 6 || !carbons.every(id =>
    ring.filter(([a, b]) => a === id || b === id).map(edge => edge[2]).sort().join() === '1,2')) return s
  return { atoms: s.atoms, bonds: s.bonds.map(edge => ring.includes(edge) ? [edge[0], edge[1], 4] : edge) }
}

function mappings(target: Skeleton, result: Skeleton) {
  const heavy = result.atoms.flatMap((label, id) => label === 'H' ? [] : [id])
  if (target.atoms.length !== heavy.length || heavy.length > 7) return []
  const maps: number[][] = []
  const map: number[] = []
  const order = (s: Skeleton, a: number, b: number) =>
    s.bonds.find(([x, y]) => x === a && y === b || x === b && y === a)?.[2] ?? 0

  function visit(i: number) {
    if (i === heavy.length) {
      maps.push([...map])
      return
    }
    const atom = heavy[i]
    target.atoms.forEach((label, id) => {
      if (label !== result.atoms[atom] || map.includes(id)) return
      for (let j = 0; j < i; j++) {
        const other = heavy[j]
        if (order(result, atom, other) !== order(target, id, map[other])) return
      }
      map[atom] = id
      visit(i + 1)
      delete map[atom]
    })
  }
  visit(0)
  return maps
}

export function auditSignals(target: Skeleton, prediction: NmrPrediction) {
  const result = readResult(prediction.displayMolfile)
  const candidates = mappings(referenceBonds(target), referenceBonds(result))
  const sorted = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b)
  return prediction.signals.map(signal => {
    if (!signal.integral || sorted(signal.atomIndices).length !== signal.integral) throw new Error('Invalid group')
    const resultAnchors = sorted(signal.atomIndices.map(id => {
      if (prediction.nucleus === '13C' && result.atoms[id] === 'C') return id
      if (prediction.nucleus !== '1H' || result.atoms[id] !== 'H') throw new Error('Wrong nucleus')
      const bonds = result.bonds.filter(([a, b]) => a === id || b === id)
      if (bonds.length !== 1 || bonds[0][2] !== 1) throw new Error('Missing H bond')
      const [a, b] = bonds[0]
      const anchor = a === id ? b : a
      if (result.atoms[anchor] === 'H') throw new Error('Expected heavy atom')
      return anchor
    }))
    // Only an invariant SET can be associated with the target. Never zip the two arrays.
    const sets = candidates.map(map => sorted(resultAnchors.map(id => map[id])))
    const targetGroup = sets.length && sets.every(group => group.join() === sets[0].join()) ? sets[0] : null
    return { ppm: signal.delta, integral: signal.integral, resultAnchors, targetGroup }
  })
}
