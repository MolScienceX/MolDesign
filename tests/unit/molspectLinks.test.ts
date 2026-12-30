import { expect, it, vi } from 'vitest'
import { createNmrTrial, type NmrTrialResult } from '../../packages/core/src/plugins/officialNmr'
import { auditSignals } from '../fixtures/nmrSignalAudit'
import { fixtureService, FixtureWorker, samples, readLibrary, referenceMol } from '../fixtures/officialNmr'
import { linkSignals } from '../../packages/MolSpect-NMR-offline/links'
import { atomsForItem, itemsForAtom, trialHit } from '../../packages/plugin-sdk/src'
import { beforeEach, afterEach } from 'vitest'

vi.mock('../../packages/core/src/plugins/predictionTransport', async () => ({
  openPredictionFrame: (await import('../fixtures/officialNmr')).openFixtureFrame,
}))

beforeEach(() => { vi.stubGlobal('Worker', FixtureWorker) })
afterEach(() => vi.unstubAllGlobals())

async function run(sample: typeof samples[number], nucleus: '1H' | '13C') {
  const lifetime = new AbortController()
  const grant = { ket: sample.ket, current: () => true, signal: lifetime.signal, release: vi.fn() }
  const registry = createNmrTrial({ authorize: () => grant, convert: referenceMol, service: fixtureService(readLibrary) })
  const results: NmrTrialResult[] = []
  const task = registry.start({ nucleus }, lifetime.signal, result => results.push(result))
  expect(await task.completion).toBe('delivered')
  expect(grant.release).toHaveBeenCalledOnce()
  return results[0]
}

it('matches independent S01, ethanol and benzene groups for both nuclei', async () => {
  for (const sample of samples) {
    const { atoms, bonds } = JSON.parse(sample.ket).mol0
    const input = { atoms: atoms.map((a: { label: string }) => a.label),
      bonds: bonds.map((b: { atoms: number[]; type: number }) => [...b.atoms, b.type]) }
    for (const nucleus of ['1H', '13C'] as const) {
      const { prediction, links, snapshotId } = await run(sample, nucleus)
      const expected = auditSignals(input, prediction)
      expect(links.snapshotId).toBe(snapshotId)
      expect(links.groups).toHaveLength(expected.length)
      expect(prediction.signals.map(s => s.integral)).toEqual(sample.integrals[nucleus === '1H' ? 0 : 1])
      for (const [index, row] of expected.entries()) {
        const group = links.groups[index]
        expect(row.targetGroup).not.toBeNull()
        expect(group.targetIds).toEqual(row.targetGroup!.map(id => 'a' + id))
        expect(group.anchorIds).toEqual(row.resultAnchors.map(id => 'r' + id))
        expect(group.match).toBe(row.targetGroup!.length > 1 ? 'group' : 'exact')
        expect(group.resultIds).toEqual(prediction.signals[index].atomIndices.map(id => 'r' + id))
        expect(atomsForItem(links, group.itemId)).toEqual(group.resultIds)
      }
    }
  }
})

it('rejects a partial equivalent group and changed connectivity, never guesses by array position', async () => {
  const { prediction, links } = await run(samples[2], '1H')
  const target = { snapshotId: links.snapshotId, mol: await referenceMol(samples[2].ket),
    atomIds: Array.from({ length: 6 }, (_, i) => 'a' + i) }
  const first = prediction.signals[0]
  expect(links.groups[0].anchorIds).toHaveLength(6)
  const partial = { ...first, integral: 1, atomIndices: [first.atomIndices[0]] }
  const ambiguous = linkSignals(target, { ...prediction, signals: [partial] })
  expect(ambiguous.groups[0]).toMatchObject({ match: 'result-only', targetIds: [] })
  const changed = { ...target, mol: target.mol.replace(/  2  0  0  0  0\n/, '  1  0  0  0  0\n') }
  expect(changed.mol).not.toBe(target.mol)
  expect(linkSignals(changed, prediction).groups[0].targetIds).toEqual([])
  const both = linkSignals(target, { ...prediction, signals: [first, { ...first, id: 'another' }] })
  expect(itemsForAtom(both, both.groups[0].resultIds[0])).toEqual([first.id, 'another'])
})

it('only accepts hits in the matching structure version and snapshot', () => {
  const ref = { snapshotId: 's', structureId: 'result' }
  const graphic = { ...ref, version: 1 as const, svg: '<svg/>', style: {}, viewBox: [10, 0, 100, 50] as const,
    atoms: [{ id: 'r0', x: 60, y: 25, radius: 4 }], bonds: [] }
  expect(trialHit(graphic, ref, 200, 100, 400, 200)).toBe('r0')
  expect(trialHit(graphic, ref, 100, 100, 200, 200)).toBe('r0')
  expect(trialHit(graphic, { ...ref, snapshotId: 'other' }, 200, 100, 400, 200)).toBeNull()
  expect(trialHit(graphic, { ...ref, structureId: 'input' }, 200, 100, 400, 200)).toBeNull()
  expect(trialHit({ ...graphic, version: 2 }, ref, 200, 100, 400, 200)).toBeNull()
})

it('input stereochemistry remains result-only even when the same H wedge on generated CH2 is harmless', async () => {
  const { prediction, links } = await run(samples[1], '1H')
  const mol = (await referenceMol(samples[1].ket)).replace('  1  2  1  0', '  1  2  1  1')
  const target = { mol, snapshotId: links.snapshotId, atomIds: ['a0', 'a1', 'a2'] }
  expect(links.groups.map(g => g.anchorIds)).toEqual([['r2'], ['r1'], ['r0']])
  expect(linkSignals(target, prediction).groups.every(g => g.match === 'result-only')).toBe(true)
})
