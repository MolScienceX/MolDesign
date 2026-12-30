import { createManager } from '../../shared/officialState'
import { strToU8 } from 'fflate'
import { expect, it } from 'vitest'
import { members, manifest, verifyArchive } from '../../shared/officialArchive'
import { fixture, bytes, pin, files, pack, pinFor } from '../fixtures/officialArchive'

it('verifies the exact payload on every load and never shares mutable input', async () => {
  const input = bytes.slice()
  const opened = verifyArchive(input, pin)
  input.fill(0)
  expect((await opened)['predict.js']).toEqual(files['predict.js'])
  await expect(verifyArchive(input, pin)).rejects.toThrow()
})

it('rejects a replaced provider, missing library, extra code, wrong size or wrong member hash', async () => {
  for (const key of members) {
    const replaced = pack({ ...files, [key]: strToU8('replacement') })
    const partial = pack(Object.fromEntries(Object.entries(files).filter(([name]) => name !== key)))
    for (const candidate of [partial, replaced]) {
      await expect(verifyArchive(candidate, { ...pin, ...pinFor(candidate) })).rejects.toThrow()
    }
    const wrong = { ...pin.members[key], size: pin.members[key].size + 1 }
    await expect(verifyArchive(bytes, { ...pin, members: { ...pin.members, [key]: wrong } })).rejects.toThrow()
  }
  const extra = pack({ ...files, 'extra.js': strToU8('unused') })
  await expect(verifyArchive(extra, { ...pin, ...pinFor(extra) })).rejects.toThrow()
})

it('also checks the approved identity, compatibility and entry points', async () => {
  const changed = { ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, id: 'other' })) }
  const archive = pack(changed)
  const members = { ...pin.members, 'manifest.json': pinFor(changed['manifest.json']) }
  await expect(verifyArchive(archive, { ...pinFor(archive), members })).rejects.toThrow()
})

it('blocks new work immediately, keeps existing exports after window close and never reseeds after removal', async () => {
  const f = fixture()
  const execute = f.start()
  const request = (kind: 'window' | 'calculation' | 'export', id: string) =>
    execute('editor', { action: 'acquire', kind, id })
  expect((await request('window', 'one')).page).toContain('molspect')
  expect((await request('calculation', 'two')).worker).toEqual(files['predict.js'])
  await request('export', 'three')
  expect((await execute('editor', { action: 'disable' })).counts).toEqual({ calculation: 1, window: 1, export: 1 })
  for (const kind of ['window', 'calculation', 'export'] as const) await expect(request(kind, 'new')).rejects.toThrow()
  expect((await f.start()('other', { action: 'status' })).mode).toBe('disabled')
  await execute('editor', { action: 'remove' })
  for (const id of ['one', 'two', 'one']) await execute('editor', { action: 'release', id })
  await execute('wrong', { action: 'release', id: 'three' })
  expect(f.get().archive).toBeDefined()
  expect((await execute('editor', { action: 'release', id: 'three' })).mode).toBe('removed')
  expect(f.get().archive).toBeUndefined()
  expect((await f.start()('editor', { action: 'status' })).mode).toBe('removed')
  expect(f.get().defaults).toBe(1)
  expect((await execute('editor', { action: 'install', bytes })).mode).toBe('enabled')
})

it('rejects damaged loads, interrupted writes, untrusted replacements and revoked releases', async () => {
  const f = fixture()
  const execute = f.start()
  const status = { action: 'status' } as const
  f.full(true)
  await expect(execute('a', status)).rejects.toThrow()
  f.full(false)
  expect((await execute('a', status)).mode).toBe('enabled')
  f.full(true)
  await expect(execute('a', { action: 'disable' })).rejects.toThrow()
  f.full(false)
  expect((await f.start()('a', status)).mode).toBe('enabled')
  await expect(execute('a', { action: 'install', bytes: bytes.slice(1) })).rejects.toThrow()
  expect((await f.start()('a', status)).mode).toBe('enabled')
  f.get().archive!.fill(0)
  await expect(execute('a', { action: 'acquire', id: 'task', kind: 'calculation' })).rejects.toThrow()
  expect((await f.start()('a', status)).mode).toBe('damaged')
  await execute('a', { action: 'install', bytes })
  await execute('a', { action: 'revoke' })
  await expect(execute('a', { action: 'enable' })).rejects.toThrow()
  expect((await f.start()('a', status)).mode).toBe('revoked')
})

it('reclaims vanished owners, and waits for all three holds before replacing the package', async () => {
  const f = fixture()
  const execute = f.start()
  await execute('a', { action: 'acquire', id: 'win', kind: 'window' })
  await execute('b', { action: 'acquire', id: 'out', kind: 'export' })
  await expect(execute('c', { action: 'install', bytes })).rejects.toThrow()
  await execute('c', { action: 'remove' })
  expect((await execute('a', { action: 'disconnect' })).mode).toBe('removing')
  expect((await execute('b', { action: 'disconnect' })).mode).toBe('removed')
})

it('waiting for a bundled update preserves disabling and rejects an old page after a switch', async () => {
  const store = fixture()
  const old = store.start()
  await old('tab', { action: 'acquire', id: 'win', kind: 'window' })
  await old('tab', { action: 'disable' })
  const next = { ...files, 'predict.js': strToU8('new worker') }
  const archive = pack(next)
  const newPin = { ...pinFor(archive), members: { ...pin.members, 'predict.js': pinFor(next['predict.js']) } }
  const update = createManager(newPin, { ...store.db, seed: async () => archive })
  expect((await update('next', { action: 'status' })).mode).toBe('waiting')
  await old('tab', { action: 'release', id: 'win' })
  expect((await update('next', { action: 'status' })).mode).toBe('disabled')
  await update('next', { action: 'enable' })
  await expect(old('tab', { action: 'acquire', id: 'late', kind: 'calculation' })).rejects.toThrow()
  expect(store.get().state?.digest).toBe(newPin.sha256)
})

it('an invalid or interrupted replacement preserves the last verified local bytes', async () => {
  const f = fixture()
  const run = f.start()
  await run('user', { action: 'status' })
  f.full(true)
  await expect(run('user', { action: 'install', bytes })).rejects.toThrow()
  f.full(false)
  expect((await f.start()('user', { action: 'check' })).mode).toBe('enabled')
  expect(f.get().archive).toEqual(bytes)
})

it('finishes a previously admitted removal after interrupted cleanup', async () => {
  const f = fixture()
  const manager = f.start()
  await manager('a', { action: 'acquire', id: 'win', kind: 'window' })
  await manager('b', { action: 'remove' })
  f.get().state!.holds = []
  expect((await f.start()('b', { action: 'status' })).mode).toBe('removed')
  expect(f.get().archive).toBeUndefined()
})

it('checks the ZIP itself even if the size and every member match', async () => {
  const different = { ...pin, sha256: '0'.repeat(64) }
  await expect(verifyArchive(bytes, different)).rejects.toThrow('digest')
})

it('revokes the exact archive through restart and rollback, allowing only a verified different release', async () => {
  const f = fixture()
  const run = f.start()
  await run('admin', { action: 'status' })
  await run('admin', { action: 'revoke' })
  expect((await f.start()('admin', { action: 'status' })).mode).toBe('revoked')
  await expect(run('admin', { action: 'install', bytes })).rejects.toThrow()
  const replacement = { ...files, 'predict.js': strToU8('new worker') }
  const next = pack(replacement)
  const newPin = { ...pinFor(next), members: { ...pin.members, 'predict.js': pinFor(replacement['predict.js']) } }
  const update = createManager(newPin, { ...f.db, seed: async () => next })
  expect((await update('new', { action: 'status' })).mode).toBe('enabled')
  expect((await f.start()('old', { action: 'status' })).mode).toBe('revoked')
  await expect(f.start()('old', { action: 'install', bytes })).rejects.toThrow()
  expect(f.get().state?.digest).toBe(newPin.sha256)
})
