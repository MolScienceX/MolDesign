import { generateKeyPairSync } from 'node:crypto'
import * as view from '../../shells/electron/main/pluginView'
import { expect, it, vi } from 'vitest'
import { samplePayload } from '../fixtures/pluginPayload'
import { signPayload, signPolicy } from '../../scripts/pluginEnvelope'
import { desktopManager } from '../../shells/electron/main/pluginSwitch'
import { fixture, pin, bytes } from '../fixtures/officialArchive'

it('records a floor only after success, drains all holds, preserves removals and ignores older media', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const trust = { daily: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') }
  const build = async (n: number) => signPayload(await samplePayload('1.0.' + n, n, '1.12.6', '2.0.0'), privateKey)
  const a = await build(1), b = await build(2)
  const f = fixture()
  const start = (media?: Buffer) => desktopManager(pin, f.db, trust, '1.12.6', async () => media)
  const run = start()
  const status = { action: 'status' } as const
  const approve = (client: typeof run, file: Uint8Array) => client('x', { action: 'preview', bytes: file })
    .then(reply => client('x', { action: 'confirm', token: reply.preview!.token }))
  await run('x', status)
  await run('x', { action: 'remove' })
  await run('x', { action: 'preview', bytes: b })
  await run('x', { action: 'cancel' })
  expect(f.get().state?.floor).toBeUndefined()
  expect((await approve(run, a)).version).toBe('1.0.1')
  const first = await run('x', { action: 'acquire', kind: 'calculation', id: 'probe', nucleus: '1H' })
  expect(first.release?.version).toBe('1.0.1')
  await run('x', { action: 'release', id: 'probe' })
  await run('x', { action: 'reserve', id: 'retry' })
  expect((await run('x', { action: 'acquire', kind: 'window', id: 'retry' })).counts.window).toBe(1)
  await run('x', { action: 'release', id: 'retry' })
  const review = await run('x', { action: 'preview', bytes: b })
  await expect(run('other', { action: 'confirm', token: review.preview!.token })).rejects.toThrow('expired')
  await run('x', { action: 'disconnect' })
  await expect(run('x', { action: 'confirm', token: review.preview!.token })).rejects.toThrow('expired')
  const check = vi.spyOn(view, 'preflight').mockImplementationOnce(() => { throw new Error('preflight') })
  try { await expect(approve(run, b)).rejects.toThrow('preflight') } finally { check.mockRestore() }
  expect((await start()('x', status)).version).toBe('1.0.1')
  f.full(true)
  await expect(approve(run, b)).rejects.toThrow()
  f.full(false)
  expect((await start()('x', status)).version).toBe('1.0.1')
  for (const kind of ['calculation', 'export', 'window'] as const) {
    await run('x', { action: 'acquire', id: kind, kind, nucleus: '1H' })
  }
  expect((await approve(run, b)).mode).toBe('waiting')
  await expect(run('x', { action: 'acquire', id: 'new', kind: 'window' })).rejects.toThrow()
  for (const id of ['window', 'calculation']) await run('x', { action: 'release', id })
  expect(f.get().state?.floor?.sequence).toBe(1)
  await run('x', { action: 'release', id: 'export' })
  expect(f.get().state?.floor?.sequence).toBe(2)
  const installed = f.get().archive
  await approve(run, b)
  expect(f.get().archive === installed).toBe(true)
  const obsolete = desktopManager(pin, f.db, trust, '2.0.0', async () => a)
  expect(await obsolete('x', status)).toMatchObject({ mode: 'damaged', problem: 'compatibility' })
  const second = await run('x', { action: 'acquire', kind: 'calculation', id: 'probe', nucleus: '1H' })
  expect(second.engineSha256).not.toBe(first.engineSha256)
  await run('x', { action: 'release', id: 'probe' })
  expect(await start(a)('x', status)).toMatchObject({ version: '1.0.2', mode: 'enabled' })
  await expect(approve(run, a)).rejects.toThrow('rollback')
  await expect(run('x', { action: 'install', bytes })).rejects.toThrow()
  await run('x', { action: 'remove' })
  expect((await start(b)('x', status)).mode).toBe('removed')
  await expect(approve(run, a)).rejects.toThrow()
  expect((await approve(run, b)).mode).toBe('enabled')
  await run('x', { action: 'revoke' })
  await expect(approve(run, b)).rejects.toThrow()
  const fresh = fixture()
  const boot = (file: Buffer) => desktopManager(pin, fresh.db, trust, '1.12.6', async () => file)
  await boot(a)('x', status)
  await boot(a)('x', { action: 'disable' })
  expect(await boot(b)('x', status)).toMatchObject({ version: '1.0.2', mode: 'disabled' })
})

function policyFixture() {
  const pair = () => {
    const keys = generateKeyPairSync('ed25519')
    return { secret: keys.privateKey, key: keys.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64') }
  }
  const daily = pair(), old = pair(), next = pair()
  const f = fixture()
  const start = (backup: typeof old, media?: Buffer) =>
    desktopManager(pin, f.db, { daily: daily.key, backup: backup.key }, '1.12.6', async () => media)
  const build = async (n: number) => signPayload(await samplePayload('1.0.' + n, n, '1.12.6', '2.0.0'), daily.secret)
  const notice = (backup: typeof old, sequence: number, revoked: string[] = []) =>
    signPolicy({ sequence, daily: daily.key, revoked }, backup.secret)
  const approve = async (run: ReturnType<typeof start>, bytes: Buffer) => {
    const { preview } = await run('host', { action: 'preview', bytes })
    return run('host', { action: 'confirm', token: preview!.token })
  }
  return { old, next, f, start, build, notice, approve }
}

it('keeps removal across revocation, newer bundled media and restart until an explicit install', async () => {
  const { old, f, start, build, notice, approve } = policyFixture()
  const a = await build(1), b = await build(2)
  const first = start(old)
  await approve(first, a)
  const { digest, floor } = f.get().state!
  await first('host', { action: 'remove' })
  const second = start(old, b)
  expect((await second('host', { action: 'status' })).mode).toBe('removed')
  expect((await approve(second, notice(old, 1, [digest]))).mode).toBe('removed')
  const third = start(old, b)
  expect((await third('host', { action: 'status' })).mode).toBe('removed')
  expect(f.get().archive).toBeUndefined()
  expect(f.get().state).toMatchObject({ floor, revoked: [digest] })
  await expect(approve(third, a)).rejects.toThrow('revoked')
  expect(await approve(third, b)).toMatchObject({ mode: 'enabled', version: '1.0.2' })
})

it('allows only a fresh policy from the replacement backup before executing or importing packages', async () => {
  const { old, next, f, start, build, notice, approve } = policyFixture()
  const a = await build(1), b = await build(2), c = await build(3)
  const first = start(old)
  await approve(first, b)
  const floor = f.get().state!.floor
  const revoked = 'c'.repeat(64)
  await approve(first, notice(old, 1, [revoked]))
  expect((await start(old)('host', { action: 'status' })).mode).toBe('enabled')
  const second = start(next, c)
  expect(await second('host', { action: 'status' })).toMatchObject({ desktop: true, problem: 'policy', mode: 'revoked' })
  await expect(second('host', { action: 'acquire', id: 'x', kind: 'calculation' })).rejects.toThrow()
  await expect(approve(second, c)).rejects.toThrow()
  await expect(approve(second, notice(old, 2))).rejects.toThrow()
  await expect(approve(second, notice(next, 1))).rejects.toThrow()
  expect(await approve(second, notice(next, 2))).toMatchObject({ mode: 'enabled', version: '1.0.2' })
  expect(f.get().state).toMatchObject({ revoked: [revoked], floor })
  const final = start(next)
  await expect(approve(final, a)).rejects.toThrow('rollback')
  expect((await final('host', { action: 'acquire', id: 'ok', kind: 'window' })).version).toBe('1.0.2')
})

it('preserves removal of the bundled ZIP even when its old digest is revoked', async () => {
  const { old, start, notice, approve } = policyFixture()
  const first = start(old)
  await first('host', { action: 'status' })
  await first('host', { action: 'remove' })
  await approve(first, notice(old, 1, [pin.sha256]))
  expect((await start(old)('host', { action: 'status' })).mode).toBe('removed')
})

it('completes an interrupted removal before asking the new backup to recover policy', async () => {
  const { old, next, f, start, build, notice, approve } = policyFixture()
  const first = start(old)
  await approve(first, await build(1))
  await approve(first, notice(old, 1))
  const state = f.get().state!
  await f.db.commit({ ...state, mode: 'removing' })
  const changed = start(next)
  expect(await changed('x', { action: 'status' })).toMatchObject({ mode: 'removed', problem: 'policy' })
  expect((await approve(changed, notice(next, 2))).mode).toBe('removed')
  expect(f.get().archive).toBeUndefined()
})
