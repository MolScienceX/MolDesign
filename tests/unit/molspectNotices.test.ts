import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { members } from '../../shared/officialArchive'

it('distributed notices identify the actual ZIP members and preserve the data license', () => {
  const notice = readFileSync('build/THIRD_PARTY_NOTICES.txt', 'utf8')
  expect(notice).toContain('MolSpect-NMR-offline.zip')
  expect(notice).not.toContain('nmr-data/')
  for (const file of ['NMR-DATA.md', 'NMRShiftDB-DATA-LICENSE.txt', 'h1.hose.json', 'c13.hose.json', 'NMR-MIT.txt']) {
    expect(members).toContain(file)
    expect(notice).toContain(file)
  }
  const license = readFileSync('packages/MolSpect-NMR-offline/nmr-data/NMRShiftDB-DATA-LICENSE.txt', 'utf8')
  expect(license).toBe(readFileSync('build/NMRShiftDB-DATA-LICENSE.txt', 'utf8'))
  expect(license).toContain('4.5 If you build a software')
  expect(license).toContain('4.7 Access to Derivative Databases')
})
