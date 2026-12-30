import { strToU8, zipSync } from 'fflate'
import { encodePayload } from '../../scripts/pluginEnvelope'
import { manifest, members } from '../../shared/officialArchive'
import { files, pinFor } from './officialArchive'

// Keep the production envelope, ZIP member list and all integrity checks.
// The large predictor, UI and databases are exercised in molspect-upgrade.
export async function samplePayload(version: string, sequence: number, minHost: string, maxHost: string) {
  const program = 'void ' + JSON.stringify(version)
  const entries: Record<string, Uint8Array> = {
    ...files,
    'manifest.json': strToU8(JSON.stringify({ ...manifest, version })),
    'predict.js': strToU8(program),
    'molspect.html': strToU8('<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src none"><style>a{}</style><div id="root"></div><script>' + program + '</script>'),
    'h1.hose.json': strToU8('[{}]'),
    'c13.hose.json': strToU8('[{},{}]'),
  }
  const bytes = zipSync(entries, { level: 0, mtime: new Date(2000, 0, 1) })
  const pins = { ...pinFor(bytes), members: Object.fromEntries(members.map(name => [name, pinFor(entries[name])])) }
  return encodePayload(version, sequence, minHost, maxHost, { bytes, pins })
}
