import { createHash } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import { members, manifest, type ArchivePin } from '../../shared/officialArchive'

export function pinFor(data: Uint8Array) {
  return { size: data.byteLength, sha256: createHash('sha256').update(data).digest('hex') }
}
export const files = Object.fromEntries(members.map(name => [name, strToU8(name === 'manifest.json' ? JSON.stringify(manifest) : name)]))
export const pack = (entries: typeof files) => new Uint8Array(zipSync(entries))
export const bytes = pack(files)
export const pin: ArchivePin = {
  ...pinFor(bytes),
  members: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, pinFor(data)])),
}
import { createManager, type Registry, type RecordState } from '../../shared/officialState'

export function fixture() {
  let state: RecordState | undefined
  let archive: Uint8Array | undefined
  let fail = false
  let defaults = 0
  const db: Registry = {
    state: async () => structuredClone(state),
    read: async () => archive,
    seed: async () => { defaults++; return bytes },
    async commit(next, contents) {
      if (fail) throw new Error('Disk full')
      state = structuredClone(next)
      if (contents !== undefined) archive = contents ?? undefined
    },
  }
  const start = () => createManager(pin, db)
  return { db, start, get: () => ({ state, archive, defaults }), full(value: boolean) { fail = value } }
}
