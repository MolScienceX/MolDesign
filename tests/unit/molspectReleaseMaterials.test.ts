import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { release } from '../../packages/MolSpect-NMR-offline/compute'
import { inspectReleaseMaterials } from '../../packages/MolSpect-NMR-offline/releaseMaterials'
import { manifest } from '../../shared/officialArchive'

const plugin = 'packages/MolSpect-NMR-offline/'
const read = (file: string) => new Uint8Array(readFileSync(file))
const inputs = {
  proton: read(plugin + 'nmr-data/h1.hose.json'),
  carbon: read(plugin + 'nmr-data/c13.hose.json'),
  dataNotes: read(plugin + 'nmr-data/README.md'),
  dataLicense: read(plugin + 'nmr-data/NMRShiftDB-DATA-LICENSE.txt'),
  engineLicense: read('build/NMR-MIT.txt'),
  notices: read('build/THIRD_PARTY_NOTICES.txt'),
}
const metadata = JSON.parse(readFileSync(plugin + 'package.json', 'utf8')) as { version: string }

it('rejects missing source material before any build, including each license and the attribution', async () => {
  for (const name of Object.keys(inputs)) {
    await expect(inspectReleaseMaterials({ ...inputs, [name]: new Uint8Array() }, metadata.version)).rejects.toThrow(name)
  }
})

it('refuses swapped spectra, changed bytes, wrong version notes and license substitution', async () => {
  const altered = inputs.proton.slice()
  altered[123] ^= 1
  for (const change of [
    { proton: inputs.carbon, carbon: inputs.proton },
    { proton: altered },
    { dataNotes: inputs.notices },
    { dataLicense: inputs.engineLicense },
    { engineLicense: inputs.dataLicense },
    { notices: inputs.engineLicense },
  ]) await expect(inspectReleaseMaterials({ ...inputs, ...change }, metadata.version)).rejects.toThrow()
  await expect(inspectReleaseMaterials(inputs, '0.0.0')).rejects.toThrow('engineVersion')
})

it('derives a source inventory from the real plugin without trusting the host for version or library identity', async () => {
  const result = await inspectReleaseMaterials(inputs, metadata.version)
  expect(result.release).toEqual(release)
  expect(manifest).toMatchObject(result.release)
  for (const [name, bytes] of Object.entries(inputs)) {
    expect(result.inventory[name]).toEqual({ size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
})
