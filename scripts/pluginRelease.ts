import { readFileSync } from 'node:fs'
import { encodePayload, validateRelease } from './pluginEnvelope'
import path from 'node:path'
import { buildOfficialPackage } from '../shells/nmrPage'
import { inspectReleaseMaterials } from '../packages/MolSpect-NMR-offline/releaseMaterials'
export { signPayload, signPolicy } from './pluginEnvelope'
import { manifest } from '../shared/officialArchive'

export async function buildPayload(version: string, sequence: number, minHost: string, maxHost: string) {
  validateRelease(version, sequence, minHost, maxHost)
  const root = 'packages/MolSpect-NMR-offline/'
  const read = (name: string) => new Uint8Array(readFileSync(name))
  const resource = (name: string) => read(root + 'nmr-data/' + name)
  const { release, inventory } = await inspectReleaseMaterials({
    proton: resource('h1.hose.json'), carbon: resource('c13.hose.json'), dataNotes: resource('README.md'),
    dataLicense: resource('NMRShiftDB-DATA-LICENSE.txt'), notices: read('build/THIRD_PARTY_NOTICES.txt'),
    engineLicense: read('build/NMR-MIT.txt'),
  }, JSON.parse(readFileSync(root + 'package.json', 'utf8')).version)
  for (const [key, value] of Object.entries(release)) {
    if (key !== 'version' && manifest[key as keyof typeof manifest] !== value) throw new Error('Release mismatch: ' + key)
  }
  const { pins, bytes } = await buildOfficialPackage({
    name: 'nmr-no-eval', enforce: 'pre',
    async resolveId(source, importer, options) {
      const found = await this.resolve(source, importer, { ...options, skipSelf: true })
      const match = found?.id.replaceAll('\\', '/').match(/openchemlib-extended\/lib\/extend\/(getAllPaths|getConnectivityMatrix)\.js$/)
      return match ? path.resolve('scripts/shims/ocl-' + match[1] + '.cjs') : null
    },
  }, version)
  const sources = { proton: 'h1.hose.json', carbon: 'c13.hose.json', dataNotes: 'NMR-DATA.md',
    dataLicense: 'NMRShiftDB-DATA-LICENSE.txt', notices: 'THIRD_PARTY_NOTICES.txt', engineLicense: 'NMR-MIT.txt' }
  for (const [key, name] of Object.entries(sources)) {
    if (pins.members[name].sha256 !== inventory[key].sha256) throw new Error('Changed source: ' + key)
  }
  return encodePayload(version, sequence, minHost, maxHost, { bytes, pins })
}
