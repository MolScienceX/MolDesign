import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EDITOR_ENGINE_BASELINE_VERSION, verifyEngineVersion } from '../../packages/core/src/ketcher/editorCompatibility'
import { I18N_TABLE_LOCATION, LAYOUT_CSS_ANCHORS, NOMINAL_FONT_ANCHOR, REQUIRED_TESTIDS } from '../../packages/core/src/ketcher/upstreamSurface'

describe('上游表面清单', () => {
  it('原生 testid 清单稳定且无重复', () => {
    expect(REQUIRED_TESTIDS).toHaveLength(7)
    expect(new Set(REQUIRED_TESTIDS).size).toBe(REQUIRED_TESTIDS.length)
    expect(REQUIRED_TESTIDS).toContain('zoom-selector')
    expect(REQUIRED_TESTIDS).toContain('settings-button')
  })

  it('布局锚点都真实出现在 editor-layout.css', () => {
    const css = readFileSync('packages/core/src/styles/editor-layout.css', 'utf8')
    const missing = LAYOUT_CSS_ANCHORS.filter((anchor) => !css.includes(anchor))
    expect(missing).toEqual([])
    expect(css).toContain(NOMINAL_FONT_ANCHOR)
  })

  it('汉化键表位置存在', () => {
    expect(existsSync(I18N_TABLE_LOCATION)).toBe(true)
  })
})

describe('Ketcher 版本哨兵', () => {
  it('版本一致（或无注入值）时不提示', () => {
    expect(verifyEngineVersion(EDITOR_ENGINE_BASELINE_VERSION)).toBeNull()
    expect(verifyEngineVersion(null)).toBeNull()
  })

  it('版本不一致时给出可定位的中文提示', () => {
    const message = verifyEngineVersion('9.9.9')
    expect(message).toContain('9.9.9')
    expect(message).toContain(EDITOR_ENGINE_BASELINE_VERSION)
    expect(message).toContain('verify:ketcher')
  })
})
