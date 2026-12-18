import { describe, expect, it } from 'vitest'
import { isMeasurableElement } from '../../packages/core/src/ketcher/editorAdapter'

function elementStub(classes: string[], inDefs = false, inGrid = false) {
  return {
    classList: { contains: (name: string) => classes.includes(name) },
    closest: (selector: string) => {
      if (selector === 'defs' && inDefs) return {}
      if (selector === 'g.mold-grid' && inGrid) return {}
      return null
    },
  } as unknown as Element
}

describe('离屏导出测量过滤', () => {
  it('忽略背景层、图片层、选区层与网格', () => {
    expect(isMeasurableElement(elementStub(['backgroundLayer']))).toBe(false)
    expect(isMeasurableElement(elementStub(['imagesLayer']))).toBe(false)
    expect(isMeasurableElement(elementStub(['selectionLayer']))).toBe(false)
    expect(isMeasurableElement(elementStub([], false, true))).toBe(false)
  })

  it('忽略 defs 内的定义元素，保留真实结构元素', () => {
    expect(isMeasurableElement(elementStub([], true))).toBe(false)
    expect(isMeasurableElement(elementStub(['bond']))).toBe(true)
    expect(isMeasurableElement(elementStub(['atom']))).toBe(true)
  })
})
