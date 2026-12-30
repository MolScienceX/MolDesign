import type { TrialLinks, TrialMolecule } from '../plugin-sdk/src'
import type { NmrPrediction } from './src'

type Graph = {
  labels: string[]
  adjacent: Map<number, number>[]
  heavy: number[]
  comparable: boolean
}

// Only prove a link for plain, uncharged, non-isotopic structures. A property
// we don't interpret may break symmetry, so never discard it and guess.
function graph(mol: string): Graph {
  const rows = mol.split(/\r?\n/)
  const count = Number(rows[3]?.slice(0, 3))
  const bonds = Number(rows[3]?.slice(3, 6))
  const end = 4 + count + bonds
  if (!rows[3]?.endsWith('V2000') || !Number.isInteger(count) || count < 1 ||
      !Number.isInteger(bonds) || bonds < 0 || rows.length <= end) throw new Error('Invalid result structure')
  const atomRows = rows.slice(4, 4 + count)
  const labels = atomRows.map(row => row.slice(31, 34).trim())
  const adjacent = labels.map(() => new Map<number, number>())
  let comparable = rows[end].trim() === 'M  END' && atomRows.every(row => !/[^\s0]/.test(row.slice(34)))
    && labels.every(label => /^(C|O|N|S|P|F|Cl|Br|I|H)$/.test(label))
  const wedges: number[] = []
  for (const row of rows.slice(4 + count, end)) {
    const a = Number(row.slice(0, 3)) - 1
    const b = Number(row.slice(3, 6)) - 1
    const order = Number(row.slice(6, 9))
    if (!adjacent[a] || !adjacent[b] || a === b || adjacent[a].has(b)) throw new Error('Invalid bond')
    const stereo = Number(row.slice(9, 12))
    if (order === 1 && labels[b] === 'H' && (stereo === 1 || stereo === 6)) wedges.push(a)
    else if (stereo !== 0) comparable = false
    if (![1, 2, 3, 4].includes(order) || /[^\s0]/.test(row.slice(12))) comparable = false
    adjacent[a].set(b, order)
    adjacent[b].set(a, order)
  }
  // The engine puts a wedge on one newly expanded ethanol CH2 hydrogen.
  // Only ignore it on a carbon with at least two ordinary H neighbours.
  for (const id of wedges) {
    if (labels[id] !== 'C' || [...adjacent[id].keys()].filter(to => labels[to] === 'H').length < 2) comparable = false
  }
  const heavy = labels.flatMap((label, id) => label === 'H' ? [] : [id])
  // Collapse the two alternating drawings of an isolated six-carbon ring.
  const ring = heavy.filter(id => labels[id] === 'C')
  if (ring.length === 6 && ring.every(id => [...adjacent[id]].filter(([to]) => labels[to] === 'C')
    .map(([, order]) => order).sort().join() === '1,2')) {
    for (const id of ring) for (const to of adjacent[id].keys()) if (labels[to] === 'C') adjacent[id].set(to, 4)
  }
  return { labels, adjacent, heavy, comparable }
}

// Enumerate only label-, degree- and bond-preserving bijections. If we hit
// either limit, discard ALL candidates, including apparently unique ones.
function correspondences(input: Graph, result: Graph) {
  const size = result.heavy.length
  if (!input.comparable || !result.comparable || input.labels.length !== size || input.heavy.length !== size ||
      size > 64 || !size) return []
  const signature = (g: Graph, atom: number) => g.labels[atom] + ':' + [...g.adjacent[atom]]
    .filter(([id]) => g.labels[id] !== 'H').map(([id, order]) => g.labels[id] + order).sort().join(',')
  const keys = input.labels.map((_, i) => signature(input, i))
  const queue = result.heavy.map(id => {
    const key = signature(result, id)
    return { id, choices: input.heavy.filter(i => keys[i] === key) }
  }).sort((a, b) => a.choices.length - b.choices.length)
  const answers: number[][] = []
  const used = new Set<number>()
  const mapped: number[] = []
  let budget = 20000
  function visit(depth: number): boolean {
    if (depth === size) {
      answers.push(mapped.slice())
      return answers.length <= 512
    }
    const { id, choices } = queue[depth]
    next: for (const choice of choices) {
      if (--budget < 0) return false
      if (used.has(choice)) continue
      for (let i = 0; i < depth; i++) {
        const prior = queue[i].id
        if (result.adjacent[id].get(prior) !== input.adjacent[choice].get(mapped[prior])) continue next
      }
      mapped[id] = choice
      used.add(choice)
      if (!visit(depth + 1)) return false
      used.delete(choice)
    }
    return true
  }
  return visit(0) ? answers : []
}

function unique(ids: number[]) {
  return [...new Set(ids)].sort((a, b) => a - b)
}

export function linkSignals(target: TrialMolecule, prediction: NmrPrediction): TrialLinks {
  const result = graph(prediction.displayMolfile)
  const input = graph(target.mol)
  const maps = target.atomIds.length === input.labels.length && new Set(target.atomIds).size === input.labels.length
    ? correspondences(input, result) : []
  const groups = prediction.signals.map(signal => {
    const anchors = unique(signal.atomIndices.map(id => {
      if (prediction.nucleus === '13C' && result.labels[id] === 'C') return id
      if (prediction.nucleus !== '1H' || result.labels[id] !== 'H' || result.adjacent[id].size !== 1) {
        throw new Error('Invalid signal atom')
      }
      const [[to, order]] = result.adjacent[id]
      if (order !== 1 || result.labels[to] === 'H') throw new Error('Invalid hydrogen attachment')
      return to
    }))
    if (!anchors.length || unique(signal.atomIndices).length !== signal.integral) throw new Error('Invalid integral')
    const candidates = maps.map(map => unique(anchors.map(id => map[id])))
    const certain = candidates.length > 0 && candidates.every(ids => ids.join() === candidates[0].join())
    const targetIds = certain ? candidates[0].map(id => target.atomIds[id]) : []
    const match = !certain ? 'result-only' as const : targetIds.length > 1 ? 'group' as const : 'exact' as const
    return { itemId: signal.id, resultIds: signal.atomIndices.map(id => 'r' + id),
      anchorIds: anchors.map(id => 'r' + id), targetIds, match }
  })
  return { snapshotId: target.snapshotId, structureId: 'result-' + prediction.nucleus, groups }
}
