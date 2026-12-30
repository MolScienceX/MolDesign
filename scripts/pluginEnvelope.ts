import { createPublicKey, sign, type KeyObject } from 'node:crypto'
import { isPublicKeyBase64 } from '../shared/updateManifestFormat.mjs'
import { manifest, type ArchivePin } from '../shared/officialArchive'

export function validateRelease(version: string, sequence: number, minHost: string, maxHost: string) {
  const valid = (s: string) => /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(s)
  if (!Number.isSafeInteger(sequence) || sequence < 1 || ![version, minHost, maxHost].every(valid)
      || minHost.localeCompare(maxHost, 'en', { numeric: true }) >= 0) throw new Error('Invalid release')
}

export function encodePayload(version: string, sequence: number, minHost: string, maxHost: string,
  { bytes, pins }: { bytes: Uint8Array; pins: ArchivePin }) {
  validateRelease(version, sequence, minHost, maxHost)
  const { id, name, engine, engineVersion, libraryVersion } = manifest
  const metadata = Buffer.from(JSON.stringify({
    publisher: 'MolDesign', id, name, version, engine, engineVersion, libraryVersion, sequence, minHost, maxHost,
    sdk: manifest.sdk, operation: manifest.operation, permissions: ['selected-molecule-read'], pins,
  }))
  const header = Buffer.alloc(16)
  header.write('MDNMR001')
  header.writeUInt32LE(metadata.length, 8)
  header.writeUInt32LE(bytes.length, 12)
  return Buffer.concat([header, metadata, bytes])
}

export function signPayload(payload: Buffer, key: KeyObject) {
  if (key.asymmetricKeyType !== 'ed25519' || key.type !== 'private') throw new Error('Expected Ed25519 private key')
  return Buffer.concat([payload, sign(null, payload, key)])
}

export function signPolicy(value: unknown, key: KeyObject) {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join() !== 'daily,revoked,sequence') {
    throw new Error('Invalid notice fields')
  }
  const { sequence, daily, revoked } = value as Record<string, unknown>
  const backup = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
  if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 1 ||
      typeof daily !== 'string' || !isPublicKeyBase64(daily) || daily === backup ||
      !Array.isArray(revoked) || !revoked.every(x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x))) {
    throw new Error('Invalid notice')
  }
  const bytes = Buffer.from('MDKEY001' + JSON.stringify({ sequence, daily, revoked }))
  if (bytes.length + 64 > 65536) throw new Error('Oversized notice')
  return signPayload(bytes, key)
}
