import { expect, it } from 'vitest'
import { strToU8 } from 'fflate'
import { files, pack, pinFor } from '../fixtures/officialArchive'
import { manifest, members, verifyArchive } from '../../shared/officialArchive'

it('one host verifies both complete releases using only the approved metadata for each release', async () => {
  for (const version of ['1.0.0', '1.1.0']) {
    const release = { ...manifest, version }
    const data: typeof files = {
      ...files, 'manifest.json': strToU8(JSON.stringify(release)),
      'predict.js': strToU8('worker ' + version), 'molspect.html': strToU8('page ' + version),
    }
    const input = pack(data)
    const pin = {
      ...pinFor(input), members: Object.fromEntries(members.map(name => [name, pinFor(data[name])])),
    }
    await expect(verifyArchive(input, pin)).rejects.toThrow('Incompatible package')
    const actual = await verifyArchive(input, pin, release)
    expect(actual['predict.js']).toEqual(data['predict.js'])
    expect(actual['molspect.html']).toEqual(data['molspect.html'])
    await expect(verifyArchive(input, pin, { ...release, version: '9.9.9' })).rejects.toThrow()
  }
})

it('rejects duplicate ZIP entries before extraction, even if the final visible files are unchanged', async () => {
  const prefix = 'repeats.js'
  const target = 'predict.js'
  const duplicate = pack({ ...files, [prefix]: files[target] })
  const buffer = Buffer.from(duplicate)
  for (let offset = buffer.indexOf(prefix); offset !== -1; offset = buffer.indexOf(prefix, offset + 1)) {
    buffer.write(target, offset)
  }
  const approved = {
    ...pinFor(buffer), members: Object.fromEntries(members.map(name => [name, pinFor(files[name])])),
  }
  await expect(verifyArchive(buffer, approved)).rejects.toThrow('Unexpected package member')
})

it('rejects renamed paths even if the archive and all member digests are known', async () => {
  const input = pack({ ...files, '../extra': files['predict.js'] })
  const approved = {
    ...pinFor(input), members: Object.fromEntries(members.map(name => [name, pinFor(files[name])])),
  }
  await expect(verifyArchive(input, approved)).rejects.toThrow('Unexpected package member')
})
