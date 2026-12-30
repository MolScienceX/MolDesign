import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createNmrTrial, type NmrTrialResult } from '../../packages/core/src/plugins/officialNmr'
import { compute, type Input } from '../../packages/MolSpect-NMR-offline/compute'
import { fixtureService, FixtureWorker, readLibrary, referenceMol, samples } from '../fixtures/officialNmr'
import { beforeEach, afterEach } from 'vitest'

vi.mock('../../packages/core/src/plugins/predictionTransport', async () => ({
  openPredictionFrame: (await import('../fixtures/officialNmr')).openFixtureFrame,
}))

beforeEach(() => { vi.stubGlobal('Worker', FixtureWorker) })
afterEach(() => vi.unstubAllGlobals())



// The boundary suite checks that no host copy remains.
it('pins the complete official library inventory', () => {
  const dir = 'packages/MolSpect-NMR-offline/nmr-data/'
  const actual = readdirSync(dir).filter(file => file.endsWith('.json')).sort().map(file => {
    const bytes = readFileSync(dir + file)
    return [file, bytes.byteLength, createHash('sha256').update(bytes).digest('hex')]
  })
  expect(actual).toEqual([
    ['c13.hose.json', 32974647, '8428d66cb34b6d0c027e17823ad4277afe9a2bc163fa6f957b4c617b1f91bc63'],
    ['h1.hose.json', 6169838, '0baa518705eca10385b3e1dad1ac59012adb90408a7f30822503de6db0bebfd3'],
  ])
})

type Reply = Awaited<ReturnType<typeof compute>>
async function run(change?: (reply: Reply) => void) {
  const permission = new AbortController()
  const results: NmrTrialResult[] = []
  let intercepted = false
  if (change) {
    vi.stubGlobal('Worker', class {
      terminate() {}
      onmessage!: (event: { data: Reply }) => void
      postMessage(input: Input & { id: number }) {
        void compute(input).then(data => {
          const reply = structuredClone(data)
          change(reply)
          intercepted = true
          this.onmessage({ data: Object.assign(reply, { id: input.id }) })
        })
      }
    })
  }
  const release = vi.fn()
  const trial = createNmrTrial({
    authorize: () => ({ ket: samples[0].ket, signal: permission.signal, current: () => true, release }),
    convert: referenceMol, service: fixtureService(readLibrary),
  })
  const task = trial.start({ nucleus: '1H' }, permission.signal, result => results.push(result))
  await task.stopped
  expect(release).toHaveBeenCalledOnce()
  if (change) expect(intercepted).toBe(true)
  return { status: await task.completion, results }
}

const mismatches: [string, (r: Reply) => void][] = [
  ['engine identity', r => { r.prediction.meta.engine = 'other' }],
  ['engine version', r => { r.prediction.meta.engineVersion = 'other' }],
  ['library version', r => { r.prediction.meta.dbVersion = 'other' }],
  ['nucleus', r => { r.prediction.nucleus = '13C' }],
  ['unit', r => { Object.assign(r, { unit: 'Hz' }) }],
  ['wrong element for a real target ID', r => {
    const pair = r.links.groups.find(g => g.targetIds.length === 2)!
    Object.assign(pair, { targetIds: [pair.targetIds[0], 'a6'] })
  }],
  ['missing member', r => {
    const pair = r.links.groups.find(g => g.targetIds.length === 2)!
    Object.assign(pair, { targetIds: pair.targetIds.slice(0, 1), match: 'exact' })
  }],
  ['duplicate member', r => {
    const pair = r.links.groups.find(g => g.targetIds.length === 2)!
    Object.assign(pair, { targetIds: [pair.targetIds[0], pair.targetIds[0]] })
  }],
  ['false integral', r => { r.prediction.signals[0].integral++ }],
  ['carbon substituted for hydrogen', r => {
    r.prediction.signals[0].atomIndices[0] = 0
    Object.assign(r.links.groups[0], { resultIds: r.prediction.signals[0].atomIndices.map(i => 'r' + i) })
  }],
  ['invented heavy atom', r => { Object.assign(r.links.groups[0], { anchorIds: ['r0', 'r1'] }) }],
]
it.each(mismatches)('host drops a worker reply with %s', async (_, change) => {
  expect(await run(change)).toEqual({ status: 'failed', results: [] })
})

it('freezes prediction, signals, groups, target IDs, parameters and provenance on a detached copy', async () => {
  const { status, results: [result] } = await run()
  expect(status).toBe('delivered')
  const { prediction, links, source } = result
  for (const part of [result, prediction, prediction.meta, prediction.signals, prediction.signals[0],
    prediction.signals[0].atomIndices, prediction.signals[0].stat, links, links.groups, links.groups[0],
    links.groups[0].targetIds, source, source.library, source.thresholds, source.thresholds.green]) {
    expect(Object.isFrozen(part)).toBe(true)
  }
  expect(() => { prediction.signals[0].delta = 0 }).toThrow()
  expect(() => { prediction.meta.dbVersion = 'other' }).toThrow()
})

it('withholds an otherwise valid response when the package is revoked at delivery', async () => {
  const service = fixtureService(readLibrary)
  const access = new AbortController()
  const deliver = vi.fn()
  const calls: string[] = []
  const trial = createNmrTrial({
    authorize: () => ({ ket: samples[0].ket, signal: access.signal, current: () => true, release: vi.fn() }),
    convert: referenceMol,
    service: async command => {
      if ('id' in command) calls.push(command.action + ':' + command.id)
      if (command.action === 'current') throw new Error('Revoked')
      return service(command)
    },
  })
  const task = trial.start({ nucleus: '1H' }, access.signal, deliver)
  await task.stopped
  expect(await task.completion).toBe('failed')
  expect(deliver).not.toHaveBeenCalled()
  expect(calls).toEqual(['acquire', 'current', 'release'].map(action => action + ':' + calls[0].split(':')[1]))
})
