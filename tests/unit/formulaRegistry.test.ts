import { afterEach, expect, it, vi } from 'vitest'
import { createFormulaRegistry, createReadOnlyRegistry, type FormulaGrant } from '../../packages/core/src/services/check/formulaRegistry'

afterEach(() => { vi.useRealTimers() })

function fixture() {
  const access = new AbortController()
  let valid = true
  const release = vi.fn()
  const grant: FormulaGrant = {
    ket: 'only-target', signal: access.signal, current: () => valid, release,
  }
  let resolve!: (value: string) => void
  let reject!: (error: Error) => void
  const promise = new Promise<string>((ok, fail) => { resolve = ok; reject = fail })
  const work = { promise, resolve, reject }
  const calculate = vi.fn((_ket: string, _signal: AbortSignal) => work.promise)
  const registry = createFormulaRegistry(() => grant)
  registry.register(calculate)
  const deliver = vi.fn()
  const start = (timeout = 5000) => registry.invoke('selection.formula', undefined, deliver, timeout)
  return { registry, calculate, deliver, work, start, release, access, expire: () => { valid = false } }
}

it('exposes only the registered description, rejects duplicates and unknown operations', async () => {
  const { registry, calculate, deliver } = fixture()
  expect(registry.lookup('selection.formula')).toEqual({
    id: 'selection.formula', input: 'selected-molecule-ket', output: ['formula'],
    effect: 'read-only', environment: 'local', execution: 'editor', authorization: 'one-selection-once',
  })
  expect(registry.lookup('all')).toBeUndefined()
  expect(() => registry.register(calculate)).toThrow()
  expect(await registry.invoke('all', undefined, deliver, 100).completion).toBe('unavailable')
  expect(calculate).not.toHaveBeenCalled()
})

it('distinguishes editor execution from locality', () => {
  expect(fixture().registry.lookup('selection.formula')?.execution).toBe('editor')
})

it('checks a separate grant and output field for each registered operation', async () => {
  const permission = new AbortController()
  const registry = createReadOnlyRegistry<string>()
  const authorize = (key: string) => key === 'mass' ? {
    ket: 'target', signal: permission.signal, current: () => true, release: vi.fn(),
  } : null
  const spec = {
    input: 'selected-molecule-ket', effect: 'read-only', authorization: 'one-selection-once',
    environment: 'local', execution: 'no-page',
  } as const
  const calculate = vi.fn(async () => ({ mass: '46', privateField: 'secret' }))
  registry.register({ ...spec, id: 'test.mass', output: ['mass'] }, authorize, calculate)
  registry.register({ ...spec, id: 'test.page', execution: 'page', output: ['picture'] }, () => null, calculate)
  expect(() => registry.register({ ...spec, id: 'test.mass', output: ['extra'] }, authorize, calculate)).toThrow()
  const deliver = vi.fn()
  expect(await registry.invoke('test.page', 'mass', deliver).completion).toBe('denied')
  expect(await registry.invoke('test.mass', 'other', deliver).completion).toBe('denied')
  expect(await registry.invoke('test.mass', 'mass', deliver).completion).toBe('delivered')
  expect(calculate).toHaveBeenCalledOnce()
  expect(deliver).toHaveBeenCalledExactlyOnceWith({ mass: '46' })
  expect(registry.lookup('test.page')?.execution).toBe('page')
  expect(registry.lookup('test.mass')?.execution).toBe('no-page')
})

it('publishes only formula, consumes a grant once and releases after settlement', async () => {
  const { start, calculate, work, deliver, release } = fixture()
  const task = start()
  expect(await start().completion).toBe('denied')
  expect(calculate).toHaveBeenCalledExactlyOnceWith('only-target', expect.any(AbortSignal))
  work.resolve('C6 H6 O')
  expect(await task.completion).toBe('delivered')
  await task.stopped
  expect(deliver).toHaveBeenCalledExactlyOnceWith({ formula: 'C6H6O' })
  expect(release).toHaveBeenCalledTimes(1)
  expect(await start().completion).toBe('denied')
})

it.each(['cancelled', 'timeout', 'revoked'] as const)('%s stops delivery before resources are released', async reason => {
  vi.useFakeTimers()
  const { start, calculate, work, deliver, release, access } = fixture()
  const task = start(10)
  if (reason === 'cancelled') task.cancel()
  if (reason === 'timeout') vi.advanceTimersByTime(10)
  if (reason === 'revoked') access.abort()
  expect(await task.completion).toBe(reason)
  expect(calculate.mock.calls[0][1].aborted).toBe(true)
  expect(release).not.toHaveBeenCalled()
  work.resolve('C')
  await task.stopped
  expect(release).toHaveBeenCalledTimes(1)
  expect(deliver).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('checks authority before transfer and again at publication', async () => {
  const early = fixture()
  early.expire()
  expect(await early.start().completion).toBe('denied')
  expect(early.calculate).not.toHaveBeenCalled()
  expect(early.release).toHaveBeenCalledOnce()
  const late = fixture()
  const task = late.start()
  late.expire()
  late.work.resolve('H2')
  expect(await task.completion).toBe('revoked')
  expect(late.deliver).not.toHaveBeenCalled()
})

it('keeps a failed computation and its private error out of the caller', async () => {
  const { start, work, release, deliver } = fixture()
  const task = start()
  work.reject(new Error('private input'))
  expect(await task.completion).toBe('failed')
  await task.stopped
  expect(release).toHaveBeenCalledOnce()
  expect(deliver).not.toHaveBeenCalled()
})
