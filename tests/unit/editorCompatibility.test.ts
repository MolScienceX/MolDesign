import { describe, expect, it } from 'vitest'
import packageJson from '../../package.json'
import {
  desktopButtons,
  EDITOR_ENGINE_BASELINE_VERSION,
} from '../../packages/core/src/ketcher/editorCompatibility'

describe('editor compatibility baseline', () => {
  it('matches all three exactly pinned engine packages', () => {
    const packages = [
      'ketcher-core',
      'ketcher-react',
      'ketcher-standalone',
    ] as const

    for (const packageName of packages) {
      expect(packageJson.dependencies[packageName]).toBe(
        EDITOR_ENGINE_BASELINE_VERSION,
      )
    }
  })

  it('keeps built-in document and brand actions hidden', () => {
    expect(desktopButtons).toEqual({
      open: { hidden: true },
      save: { hidden: true },
      clear: { hidden: true },
      about: { hidden: true },
      help: { hidden: true },
    })
  })
})
