import { readFileSync, existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EDITOR_ENGINE_BASELINE_VERSION } from '../../packages/core/src/ketcher/editorCompatibility'
import pkg from '../../package.json'

const text = (name: string) => readFileSync(name, 'utf8').replace(/\r\n/g, '\n')
const readme = text('README.md')

describe('Source distribution', () => {
  it('documents the application version and ships the pinned editor', () => {
    const lock = JSON.parse(text('package-lock.json'))
    expect(lock.packages[''].version).toBe(pkg.version)
    expect(readme).toContain('MolDesign ' + pkg.productVersion)
    for (const name of ['ketcher-core', 'ketcher-react', 'ketcher-standalone'] as const) {
      expect(pkg.dependencies[name]).toEqual(EDITOR_ENGINE_BASELINE_VERSION)
      expect(lock.packages['node_modules/' + name].version).toEqual(pkg.dependencies[name])
    }
  })

  it('keeps the database license in both distributions', () => {
    const db = text('build/NMRShiftDB-DATA-LICENSE.txt')
    expect(db).toContain('nmrshiftdb2 Database License')
    expect(db).toContain('4.5')
    expect(text('packages/MolSpect-NMR-offline/nmr-data/NMRShiftDB-DATA-LICENSE.txt')).toBe(db)
  })

  it('keeps the source and attribution links readable', () => {
    for (const link of readme.matchAll(/\]\(([^)]+)\)/g)) {
      if (!link[1].startsWith('https://')) expect(existsSync(link[1]), link[1]).toBe(true)
    }
    expect(text('NOTICE')).toContain('https://github.com/MolScienceX/MolDesign')
  })
})
