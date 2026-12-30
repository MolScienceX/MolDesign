import { generateKeyPairSync, sign } from 'node:crypto'
import { expect, it } from 'vitest'
import { findDiagnosticMarkers } from '../../scripts/check-diagnostics-surface.mjs'
import { samplePayload } from '../fixtures/pluginPayload'
import { signPayload, signPolicy } from '../../scripts/pluginEnvelope'
import { inspectPackage, acceptPolicy } from '../../shells/electron/main/pluginVerifier'

const keys = () => {
  const pair = generateKeyPairSync('ed25519')
  return { secret: pair.privateKey, key: pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') }
}
const daily = keys(), backup = keys(), next = keys()
const trust = { daily: daily.key, backup: backup.key }
// Always compare a short verdict. A failing negative test must never cause
// Vitest to format a complete decoded package in its assertion message.
async function verdict(input: Buffer, floor?: { sequence: number; digest: string }) {
  return inspectPackage(input, trust, '1.12.6', floor).then(() => 'accepted', error => String(error.message))
}
it('rejects an unauthorized publisher even with a trusted signature', async () => {
  const body = await samplePayload('1.0.0', 4, '1.12.6', '2.0.0')
  const marker = '"publisher":"MolDesign"'
  const offset = body.indexOf(marker)
  expect(offset).toBeGreaterThan(0)
  body.write('"publisher":"BadDesign"', offset)
  expect(await verdict(signPayload(body, daily.secret))).toBe('compatibility')
})

it('rejects an otherwise valid release signed by an unknown key', async () => {
  const body = await samplePayload('1.0.0', 4, '1.12.6', '2.0.0')
  expect(await verdict(signPayload(body, next.secret))).toBe('signature')
})

it('rejects different signed contents at the same sequence', async () => {
  const build = async (min: string) => signPayload(await samplePayload('1.0.0', 4, min, '2.0.0'), daily.secret)
  const { sequence, contentDigest } = await inspectPackage(await build('1.12.5'), trust, '1.12.6')
  const changed = await build('1.12.6')
  expect(await verdict(changed)).toBe('accepted')
  expect(await verdict(changed, { sequence, digest: contentDigest })).toBe('conflict')
})

it('verifies before parsing and only permits the installed sequence with identical content', async () => {
  const body = await samplePayload('1.0.0', 4, '1.12.6', '2.0.0')
  const bytes = signPayload(body, daily.secret)
  const inspect = (file: Buffer, version = '1.12.6', floor?: { sequence: number; digest: string }) =>
    inspectPackage(file, trust, version, floor)
  await expect(inspect(signPayload(body, next.secret)).then(() => 'accepted')).rejects.toThrow('signature')
  const valid = await inspect(bytes)
  const digest = valid.contentDigest
  await expect(inspect(bytes, '2.0.0')).rejects.toThrow('compatibility')
  await expect(inspect(bytes, '1.12.5')).rejects.toThrow('compatibility 1.12.6 2.0.0')
  await expect(inspect(bytes, '1.12.7', { sequence: 5, digest })).rejects.toThrow('rollback')
  await expect(inspect(bytes, '1.12.7', { sequence: 4, digest: 'different' }).then(() => 'accepted')).rejects.toThrow('conflict')
  expect((await inspect(bytes, '1.12.7', { sequence: 4, digest })).version).toBe('1.0.0')
  const changed = Buffer.from(body)
  changed.write('1.12.5', changed.indexOf('1.12.6'))
  await expect(inspect(signPayload(changed, daily.secret), '1.12.7', {
    sequence: 4, digest: valid.contentDigest,
  }).then(() => 'accepted')).rejects.toThrow('conflict')
  bytes[16] = 0
  await expect(inspect(bytes)).rejects.toThrow('signature')
  await expect(inspect(bytes.subarray(0, -1))).rejects.toThrow('size')
  await expect(inspectPackage(signPayload(body, daily.secret), {}, '1.12.6')).rejects.toThrow('signature')
})

it('only backup can rotate or revoke and policy reminders cannot roll back', () => {
  const message = Buffer.from('MDKEY001' + JSON.stringify({ sequence: 1, daily: next.key, revoked: ['a'.repeat(64)] }))
  const notice = Buffer.concat([message, sign(null, message, backup.secret)])
  const policy = acceptPolicy(notice, trust)
  expect(policy.daily).toBe(next.key)
  expect(() => acceptPolicy(notice, policy)).toThrow()
  expect(() => acceptPolicy(Buffer.concat([message, sign(null, message, daily.secret)]), trust)).toThrow()
})
it('detects a diagnostic signing identity in production', () => {
  expect(findDiagnosticMarkers('MD_TEST_TRUST_' + next.key)).toContain('MD_TEST_TRUST_')
})

it('builds bounded offline notices using a different key from the daily publisher', () => {
  const record = { sequence: 9, daily: next.key, revoked: ['b'.repeat(64)] }
  expect(acceptPolicy(signPolicy(record, backup.secret), trust)).toMatchObject(record)
  expect(() => signPolicy({ ...record, daily: backup.key }, backup.secret)).toThrow()
  expect(() => signPolicy({ ...record, revoked: ['invalid'] }, backup.secret)).toThrow()
  expect(() => signPolicy({ ...record, sequence: 0 }, backup.secret)).toThrow()
  expect(() => signPolicy({ ...record, extra: 'unreviewed' }, backup.secret)).toThrow()
})
