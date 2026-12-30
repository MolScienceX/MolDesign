import { describe, expect, it } from 'vitest'
import { fixture } from '../../packages/core/src/ketcher/testFixtures'
import { elementTitleZh, genericZh } from '../../packages/core/src/services/genericsZh'

describe('元素与通用基团中文', () => {
  it('覆盖 Generics 全部分组、显示名和描述', () => {
    const texts: string[] = []
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(visit)
        return
      }
      if (!value || typeof value !== 'object') return
      const record = value as Record<string, unknown>
      for (const key of ['title', 'displayName', 'description']) {
        if (typeof record[key] === 'string') texts.push(record[key])
      }
      Object.values(record).forEach(visit)
    }
    visit(fixture.genericLabels())
    const missing = [...new Set(texts)].filter((text) => genericZh(text) === text)
    expect(missing).toEqual([])
  })

  it('周期表使用中文元素名和符号', () => {
    expect(elementTitleZh({ number: 8, label: 'O', title: 'Oxygen' })).toBe('氧（O）')
    expect(elementTitleZh({ number: 58, label: 'Ce', title: 'Cerium' })).toBe('铈（Ce）')
  })
})
