import { createHash } from 'node:crypto'
import { isPublicKeyBase64 } from '../../../shared/updateManifestFormat.mjs'
import { manifest, members, verifyArchive, type ArchivePin, type ReleaseVersions } from '../../../shared/officialArchive'
import { authenticBytes, ed25519Key } from './updates/updateManifest'

export interface Trust {
  daily?: string
  backup?: string
  sequence?: number
  revoked?: string[]
}
export interface Floor { sequence: number; digest: string; version?: string }
export interface Release extends ReleaseVersions {
  sequence: number
  minHost: string
  maxHost: string
  pins: ArchivePin
}

declare const __PLUGIN_TRUST__: Pick<Trust, 'daily' | 'backup'>
declare const __BUILD_DIAGNOSTICS__: boolean

export function initialTrust(): Trust {
  if (typeof __PLUGIN_TRUST__ === 'undefined') return {}
  const { daily, backup } = __PLUGIN_TRUST__
  if (!daily || !backup) return {}
  return __BUILD_DIAGNOSTICS__ ? { daily: daily.slice(14), backup: backup.slice(14) } : { daily, backup }
}

const MAX = 64 * 1024 * 1024
const sha = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const version = (value: unknown) => typeof value === 'string' && /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(value)
const compare = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })
function signed(input: Buffer, keys: (string | undefined)[]) {
  const content = input.subarray(0, -64)
  if (!keys.some(key => key && authenticBytes(ed25519Key(key), content, input.subarray(-64)))) {
    throw new Error('signature')
  }
}
function parse(data: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  const value = JSON.parse(text)
  if (JSON.stringify(value) !== text) throw new Error('metadata')
  return value
}

export function acceptPolicy(input: Buffer, trust: Trust): Trust {
  if (input.length < 73 || input.length > 65536 || input.toString('latin1', 0, 8) !== 'MDKEY001') throw new Error('size')
  signed(input, [trust.backup])
  const record = parse(input.subarray(8, -64))
  if (Object.keys(record).sort().join() !== 'daily,revoked,sequence' ||
      !Number.isSafeInteger(record.sequence) || record.sequence <= (trust.sequence ?? 0) ||
      !isPublicKeyBase64(record.daily) || record.daily === trust.backup ||
      !Array.isArray(record.revoked) || !record.revoked.every(sha)) throw new Error('policy')
  return { backup: trust.backup, daily: record.daily, sequence: record.sequence,
    revoked: [...new Set<string>([...trust.revoked ?? [], ...record.revoked])] }
}

function validPin(value: ArchivePin['members'][string]) {
  return value && Number.isSafeInteger(value.size) && value.size > 0 && value.size <= MAX && sha(value.sha256)
}

export async function inspectPackage(source: Uint8Array, trust: Trust, host: string, floor?: Floor) {
  if (source.byteLength < 81 || source.byteLength > MAX + 65536 + 80) throw new Error('size')
  const input = Buffer.from(source)
  const start = 16 + input.readUInt32LE(8)
  if (input.toString('latin1', 0, 8) !== 'MDNMR001' || start > 65552 ||
      input.readUInt32LE(12) > MAX || start + input.readUInt32LE(12) + 64 !== input.length) throw new Error('size')
  signed(input, [trust.daily, trust.backup])
  const info = parse(input.subarray(16, start))
  const { sequence, minHost, maxHost, pins, engineVersion, libraryVersion } = info as Release
  if (Object.keys(info).sort().join() !== 'engine,engineVersion,id,libraryVersion,maxHost,minHost,name,operation,permissions,pins,publisher,sdk,sequence,version' ||
      info.publisher !== 'MolDesign' || info.id !== manifest.id || info.name !== manifest.name ||
      info.engine !== manifest.engine || info.operation !== manifest.operation ||
      JSON.stringify(info.permissions) !== '["selected-molecule-read"]' || info.sdk !== manifest.sdk ||
      !version(info.version) || !version(engineVersion) || typeof libraryVersion !== 'string' ||
      !/^[a-zA-Z0-9._-]{1,100}$/.test(libraryVersion) || !Number.isSafeInteger(sequence) || sequence < 1 ||
      !version(minHost) || !version(maxHost) || !version(host) || compare(minHost, maxHost) >= 0) {
    throw new Error('compatibility')
  }
  if (compare(host, minHost) < 0 || compare(host, maxHost) >= 0) {
    throw new Error('compatibility ' + minHost + ' ' + maxHost)
  }
  if (!validPin(pins) || Object.keys(pins.members).length !== members.length ||
      members.some(name => !validPin(pins.members[name]) || Object.keys(pins.members[name]).length !== 2)) throw new Error('metadata')
  if (trust.revoked?.includes(pins.sha256)) throw new Error('revoked')
  const contentDigest = createHash('sha256').update(input.subarray(0, -64)).digest('hex')
  if (floor && sequence < floor.sequence) throw new Error('rollback')
  if (floor && ((sequence === floor.sequence && contentDigest !== floor.digest) ||
      (sequence !== floor.sequence && floor.version === info.version))) throw new Error('conflict')
  const release: Release = { version: info.version, sequence, minHost, maxHost, engineVersion, libraryVersion, pins }
  const files = await verifyArchive(input.subarray(start, -64), pins, release)
  return { ...release, files, contentDigest }
}
