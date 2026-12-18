import { describe, expect, it } from 'vitest'
import { ElementColor, Generics, RxnArrowMode } from 'ketcher-core'
import { arrowKinds } from '../../packages/core/src/services/canvas/arrowKinds'

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(strings)
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings)
  return []
}

describe('Ketcher 常量表契约', () => {
  it('K-C08 ElementColor 键集快照', () => {
    expect(Object.keys(ElementColor)).toHaveLength(118)
    expect(Object.keys(ElementColor).sort()).toMatchSnapshot()
  })

  it('K-C09 Generics 标题、显示名与描述快照', () => {
    expect(strings(Generics)).toMatchSnapshot()
  })

  it('K-C14 RxnArrowMode 18 键集与 UI 类型表一致', () => {
    const upstream = Object.values(RxnArrowMode).sort()
    expect(upstream).toEqual([
      'both-ends-filled-triangle',
      'dashed-open-angle',
      'elliptical-arc-arrow-filled-bow',
      'elliptical-arc-arrow-filled-triangle',
      'elliptical-arc-arrow-open-angle',
      'elliptical-arc-arrow-open-half-angle',
      'equilibrium-filled-half-bow',
      'equilibrium-filled-triangle',
      'equilibrium-open-angle',
      'failed',
      'filled-bow',
      'filled-triangle',
      'open-angle',
      'retrosynthetic',
      'unbalanced-equilibrium-filled-half-bow',
      'unbalanced-equilibrium-filled-half-triangle',
      'unbalanced-equilibrium-large-filled-half-bow',
      'unbalanced-equilibrium-open-half-angle',
    ])
    expect(new Set(arrowKinds.map((kind) => kind.mode))).toEqual(new Set(upstream))
  })
})
