import { unzipSync } from 'fflate'

export const archiveName = 'MolSpect-NMR-offline.zip'
export const manifest = {
  format: 1, sdk: 1, id: 'org.moldesign.molspect-nmr-offline', name: 'MolSpect-NMR-offline',
  version: '0.1.0-trial.1', operation: 'nmr.predict', worker: 'predict.js', view: 'molspect.html',
  engine: 'hose-local', engineVersion: '0.2.1', libraryVersion: 'nmrshiftdb2-20260315-union',
  libraries: { '1H': 'h1.hose.json', '13C': 'c13.hose.json' },
} as const

export const members = ['manifest.json', manifest.worker, manifest.view, 'h1.hose.json', 'c13.hose.json',
  'NMR-MIT.txt', 'NMRShiftDB-DATA-LICENSE.txt', 'NMR-DATA.md', 'THIRD_PARTY_NOTICES.txt'] as const

interface Pin { size: number; sha256: string }
export interface ArchivePin extends Pin { members: Record<string, Pin> }

async function check(data: Uint8Array<ArrayBuffer>, pin: Pin) {
  if (!pin || !data?.length || data.byteLength !== pin.size) throw new Error('Invalid package size')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== pin.sha256) throw new Error('Invalid package digest')
}

export interface ReleaseVersions {
  version: string
  engineVersion: string
  libraryVersion: string
}

// Only the trusted caller selects the release. The archive cannot supply its own pins.
export async function verifyArchive(input: Uint8Array, pin: ArchivePin, release: ReleaseVersions = manifest) {
  const expected = JSON.stringify({ ...manifest, version: release.version,
    engineVersion: release.engineVersion, libraryVersion: release.libraryVersion })
  if (input.byteLength !== pin.size || input.byteLength > 64 * 1024 * 1024) throw new Error('Invalid archive size')
  const data = new Uint8Array(input)
  await check(data, pin)
  const seen = new Set<string>()
  let expanded = 0
  const files = unzipSync(data, { filter(entry) {
    expanded += entry.originalSize
    if (!members.includes(entry.name as typeof members[number]) || seen.has(entry.name) ||
        expanded > 64 * 1024 * 1024 || entry.originalSize !== pin.members[entry.name]?.size) {
      throw new Error('Unexpected package member')
    }
    seen.add(entry.name)
    return true
  } })
  if (Object.keys(files).length !== members.length) throw new Error('Unexpected package contents')
  const verified = {} as Record<typeof members[number], Uint8Array<ArrayBuffer>>
  await Promise.all(members.map(async name => {
    if (!Object.hasOwn(files, name)) throw new Error('Missing package member')
    const bytes = new Uint8Array(files[name])
    await check(bytes, pin.members[name])
    verified[name] = bytes
  }))
  if (new TextDecoder('utf-8', { fatal: true }).decode(verified['manifest.json']) !== expected) {
    throw new Error('Incompatible package')
  }
  return verified
}
