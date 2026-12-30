import { expect, it, vi } from 'vitest'
import { createNmrTrial } from '../../packages/core/src/plugins/officialNmr'
import { fixtureService, readLibrary, referenceMol, samples } from '../fixtures/officialNmr'
import { fixture } from '../fixtures/officialArchive'

it('without a worker no predictor is available on the main thread', async () => {
  expect(typeof Worker).toBe('undefined')
  const controller = new AbortController()
  const deliver = vi.fn()
  const grant = { signal: controller.signal, current: () => true, ket: samples[0].ket, release: vi.fn() }
  const trial = createNmrTrial({ authorize: () => grant, convert: referenceMol, service: fixtureService(readLibrary) })
  expect(await trial.start({ nucleus: '1H' }, controller.signal, deliver).completion).toBe('failed')
  expect(deliver).not.toHaveBeenCalled()
})

it('supplies only the requested library bytes, never a directory or network address', async () => {
  const execute = fixture().start()
  for (const nucleus of ['1H', '13C'] as const) {
    const result = await execute('owner', { action: 'acquire', id: nucleus, nucleus, kind: 'calculation' })
    expect(Object.keys(result).sort()).toEqual(['counts', 'database', 'engineSha256', 'mode', 'worker'])
    expect(new TextDecoder().decode(result.database)).toBe(nucleus === '1H' ? 'h1.hose.json' : 'c13.hose.json')
  }
})
