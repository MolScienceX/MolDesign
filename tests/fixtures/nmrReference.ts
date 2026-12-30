import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { LocalHoseProvider } from '../../packages/MolSpect-NMR-offline/src'
import { auditSignals } from './nmrSignalAudit'

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function phenol() {
  const data = JSON.parse(smallMolecule('CCCCCC'))
  data.mol0.atoms.push({ label: 'O', location: [2, 0, 0] })
  data.mol0.bonds.push({ atoms: [0, 6], type: 1 })
  return JSON.stringify(data)
}

function smallMolecule(labels: 'CCO' | 'CCCCCC') {
  const ring = labels === 'CCCCCC'
  const atoms = Array.from(labels, (label, i) => ({
    label, location: ring ? [Math.cos(i * Math.PI / 3), Math.sin(i * Math.PI / 3), 0] : [i, i % 2 / 2, 0],
  }))
  const bonds = Array.from({ length: ring ? 6 : 2 }, (_, i) => ({
    atoms: [i, (i + 1) % atoms.length], type: ring ? 1 + i % 2 : 1,
  }))
  return JSON.stringify({ root: { nodes: [{ $ref: 'mol0' }] }, mol0: { type: 'molecule', atoms, bonds } })
}

// Expected integrals in ascending ppm order, protons then carbons.
export const referenceInputs = [
  { formula: 'C6H6O', ket: phenol(), integrals: [[2, 2, 1, 1], [2, 1, 2, 1]] },
  { formula: 'C2H6O', ket: smallMolecule('CCO'), integrals: [[3, 2, 1], [1, 1]] },
  { formula: 'C6H6', ket: smallMolecule('CCCCCC'), integrals: [[6], [6]] },
]

function spectraProvider() {
  function read(id: string) {
    const bytes = readFileSync('packages/MolSpect-NMR-offline/nmr-data/' + id + '.hose.json')
    return { data: JSON.parse(bytes.toString('utf8')), hash: sha256(bytes) }
  }
  const h1 = read('h1')
  const c13 = read('c13')
  return { provider: new LocalHoseProvider({ h1: h1.data, c13: c13.data }), hashes: { '1H': h1.hash, '13C': c13.hash } }
}

let local: ReturnType<typeof spectraProvider> | undefined
export async function predictBoth(ket: string, structure: string) {
  if (!structure.split(/\r?\n/)[3]?.endsWith('V2000')) throw new Error('Expected converted MOL, not SMILES')
  const { provider, hashes } = local ??= spectraProvider()
  const data = JSON.parse(ket)
  const node = data[data.root.nodes[0].$ref]
  const target = {
    atoms: node.atoms.map((a: { label: string }) => a.label),
    bonds: node.bonds.map((b: { atoms: number[]; type: number }) => [...b.atoms, b.type]),
  }
  return Promise.all((['1H', '13C'] as const).map(async nucleus => {
    const result = await provider.predict({ structure, nucleus })
    const { engine, engineVersion, dbVersion } = result.meta
    return { nucleus: result.nucleus, engine, engineVersion, dbVersion, hash: hashes[nucleus],
      signals: result.signals, groups: auditSignals(target, result) }
  }))
}
