import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { defineTrialProvider, trialStatus } from '../../packages/plugin-sdk/src'
import { createNmrTrial } from '../../packages/core/src/plugins/officialNmr'
import { officialNmr } from '../../packages/core/src/plugins/officialNmr'
import { predictBoth } from '../fixtures/nmrReference'
import { fixtureService, FixtureWorker, readLibrary, referenceMol, samples } from '../fixtures/officialNmr'
import { beforeEach, afterEach } from 'vitest'

vi.mock('../../packages/core/src/plugins/predictionTransport', async () => ({
  openPredictionFrame: (await import('../fixtures/officialNmr')).openFixtureFrame,
}))

beforeEach(() => { vi.stubGlobal('Worker', FixtureWorker) })
afterEach(() => vi.unstubAllGlobals())

const ket = samples[0].ket
function setup(load = readLibrary, candidate = officialNmr) {
  const access = new AbortController()
  const release = vi.fn()
  const grant = { ket, signal: access.signal, current: () => !access.signal.aborted, release }
  const read = vi.fn(load)
  const progress = vi.fn()
  const deliver = vi.fn()
  const convert = vi.fn(referenceMol)
  const trial = createNmrTrial({ authorize: () => grant, convert, service: fixtureService(read) }, candidate)
  return { access, release, read, deliver, convert, progress, trial,
    start: (nucleus: '1H' | '13C' = '1H', ms?: number) => trial.start({ nucleus }, access.signal, deliver, progress, ms) }
}

it('trial example imports the SDK alone, with no executable host entry', async () => {
  expect(trialStatus).toBe('experimental')
  const provider = defineTrialProvider<number, number>({
    id: 'example.double', version: '1', input: 'number', output: ['value'], effect: 'read-only',
    environment: 'local', execution: 'no-page', authorization: 'one-selection-once',
  }, async (input, task) => { task.checkCancelled(); task.reportProgress(50); return input * 2 })
  const reportProgress = vi.fn()
  expect(await provider.run(2, { reportProgress, checkCancelled() {} })).toBe(4)
  expect(reportProgress).toHaveBeenCalledWith(50)
})

it('S01, offline without window, matches both baseline spectra and records the actual single library', async () => {
  const old = await predictBoth(ket, await referenceMol(ket))
  for (const [index, nucleus] of (['1H', '13C'] as const).entries()) {
    const f = setup()
    expect(f.trial.lookup()?.execution).toBe('no-page')
    const task = f.start(nucleus)
    expect(await task.completion).toBe('delivered')
    await task.stopped
    expect(f.read).toHaveBeenCalledTimes(1)
    expect(f.release).toHaveBeenCalledOnce()
    expect(f.progress).toHaveBeenCalled()
    expect(f.deliver).toHaveBeenCalledTimes(1)
    const { prediction, source, snapshotId } = f.deliver.mock.calls[0][0]
    expect(snapshotId).toBeTruthy()
    expect(prediction.signals).toEqual(old[index].signals)
    expect(prediction.signals.map((s: { delta: number }) => s.delta)).toEqual(index === 0
      ? [6.919, 7.319, 7.35, 9.129999999999999] : [115.55000000000001, 120.9, 129.785, 156.095])
    expect(source).toMatchObject({ packageId: 'org.moldesign.molspect-nmr-offline', packageVersion: expect.any(String),
      engine: old[index].engine, engineVersion: old[index].engineVersion,
      library: { version: old[index].dbVersion, sha256: old[index].hash }, unit: 'ppm', maxSphere: 5 })
    expect(createHash('sha256').update(await f.read.mock.results[0].value).digest('hex')).toBe(source.library.sha256)
    expect(await f.start().completion).toBe('denied')
  }
})

it('a copied declaration cannot register, and an official call cannot widen its fields', async () => {
  const fake = setup(readLibrary, { ...officialNmr })
  expect(fake.trial.lookup()).toBeUndefined()
  expect(await fake.start().completion).toBe('unavailable')
  expect(fake.read).not.toHaveBeenCalled()
  const f = setup()
  for (const request of [{ nucleus: '1H', sourceKet: true }, { nucleus: '1H', output: ['document'] }, { nucleus: '19F' }]) {
    expect(await f.trial.start(request, f.access.signal, f.deliver).completion).toBe('denied')
  }
  expect(f.convert).not.toHaveBeenCalled()
})

it('rejects substituted bytes, without using the legacy service', async () => {
  const f = setup(async () => new TextEncoder().encode('[{}]'))
  expect(await f.start().completion).toBe('failed')
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.release).toHaveBeenCalledOnce()
})

it.each(['cancelled', 'revoked', 'timeout'])('drops late replies after %s and releases only after stop', async status => {
  let resume!: (data: Uint8Array<ArrayBuffer>) => void
  const pending = new Promise<Uint8Array<ArrayBuffer>>(resolve => { resume = resolve })
  const f = setup(() => pending)
  const task = f.start('1H', status === 'timeout' ? 100 : 5000)
  await Promise.resolve()
  expect(f.read).toHaveBeenCalledOnce()
  if (status === 'cancelled') task.cancel()
  if (status === 'revoked') f.access.abort()
  expect(await task.completion).toBe(status)
  expect(f.release).not.toHaveBeenCalled()
  const before = f.progress.mock.calls.length
  resume(new Uint8Array())
  await task.stopped
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.progress).toHaveBeenCalledTimes(before)
  expect(f.release).toHaveBeenCalledOnce()
})

// Once a worker has accepted a task, a crash must not silently execute it on the main thread.
it('terminates a failed worker and does not retry through a hidden predictor', async () => {
  const terminate = vi.fn()
  vi.stubGlobal('Worker', class {
    onerror?: () => void
    terminate = terminate
    postMessage() { this.onerror?.() }
  })
  try {
    const f = setup()
    expect(await f.start().completion).toBe('failed')
    expect(terminate).toHaveBeenCalledOnce()
    expect(f.deliver).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('fails closed without a Worker even when the library is present', async () => {
  vi.stubGlobal('Worker', undefined)
  try {
    const f = setup()
    expect(await f.start().completion).toBe('failed')
    expect(f.deliver).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})
