import { generateKeyPairSync, verify } from 'node:crypto'
import { expect, it } from 'vitest'
import { samplePayload } from '../fixtures/pluginPayload'
import { signPayload } from '../../scripts/pluginEnvelope'
import { verifyArchive } from '../../shared/officialArchive'

it('signs the full versioned envelope including lengths', async () => {
  await expect(samplePayload('1.0.0', 0, '1.12.6', '2.0.0')).rejects.toThrow('release')
  await expect(samplePayload('1.0.0', 1, '2.0.0', '1.0.0')).rejects.toThrow('release')
  const data = await samplePayload('1.0.0', 11, '1.12.6', '2.0.0')
  expect(data.byteLength).toBeLessThan(16 * 1024)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const output = signPayload(data, privateKey)
  const body = output.subarray(0, -64)
  const signature = output.subarray(-64)
  expect(verify(null, body, publicKey, signature)).toBe(true)
  const start = 16 + body.readUInt32LE(8)
  const info = JSON.parse(body.toString('utf8', 16, start))
  expect(info).toMatchObject({ sequence: 11, version: '1.0.0', sdk: 1, operation: 'nmr.predict' })
  const files = await verifyArchive(body.subarray(start), info.pins, info)
  expect(new TextDecoder().decode(files['predict.js'])).toBe('void "1.0.0"')
  expect(new TextDecoder().decode(files['molspect.html'])).toContain('<script>void "1.0.0"</script>')
  for (const at of [0, 8, 20, body.length - 1]) {
    body[at] ^= 1
    expect(verify(null, body, publicKey, signature)).toBe(false)
    body[at] ^= 1
  }
})
