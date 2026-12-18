import { strToU8 } from 'fflate'
import { buildMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { createMoleculeBinding } from '../../packages/core/src/services/document/mold/structureBinding'
import type { MoldPluginData } from '../../packages/core/src/services/document/mold/pluginData'

export const sampleKet = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }] },
  mol0: { type: 'molecule', atoms: [
    { label: 'C', location: [0, 0, 0] }, { label: 'O', location: [1, 0, 0] },
  ], bonds: [{ type: 1, atoms: [0, 1] }] },
})
export const conformerPlugin = 'org.example.conformers'
export const coordinates = `plugins/${conformerPlugin}/coordinates.json`
export const settings = `plugins/${conformerPlugin}/calculation.json`
export function conformers(ket = sampleKet): MoldPluginData {
  const source = JSON.parse(ket)
  const ref = source.root.nodes.find((item: { $ref?: string }) => item.$ref && source[item.$ref]?.type === 'molecule').$ref
  const ids = source[ref].atoms.map((_: unknown, i: number) => `atom-${i + 1}`)
  const binding = createMoleculeBinding(ket, ref, ids)
  if (!binding) throw new Error('样本缺少可绑定的分子')
  return {
    descriptor: { id: conformerPlugin, schemaVersion: 7, members: [coordinates, settings], binding,
      futureMetadata: { units: 'angstrom', activeConformer: 'B' } },
    files: {
      [coordinates]: strToU8(JSON.stringify({ atomIds: ids, units: 'angstrom',
        conformers: { A: [[0, 0, 0], [1.4, 0, 0]], B: [[0, 0, 0], [0, 1.4, 0]] } })),
      [settings]: strToU8(JSON.stringify({ charge: 0, multiplicity: 1, method: 'HF' })),
    },
  }
}
export const binaryPlugin: MoldPluginData = {
  descriptor: { id: 'example.notes', schemaVersion: 99, members: ['plugins/example.notes/raw.bin'] },
  files: { 'plugins/example.notes/raw.bin': Uint8Array.of(0, 255, 128, 0) },
  memberMetadata: { 'plugins/example.notes/raw.bin': { mediaType: 'application/octet-stream' } },
}
export function sampleMold(ket = sampleKet, pluginData = [conformers(ket), binaryPlugin]) {
  return buildMoldContainer({ ket, pluginData, svg: '<svg/>', meta: {
    documentId: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b', created: '2026-11-01T12:00:00.000Z',
    modified: '2026-11-01T12:00:00.000Z', appVersion: '1.9.0', ketcherVersion: '3.18.0', omitted: [],
  } })
}
