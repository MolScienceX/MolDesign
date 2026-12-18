import { describe, expect, it } from 'vitest'
import { segmentsOverlap } from '../../packages/core/src/services/canvas/structureGeometry'

describe('键线段重叠检测', () => {
  it('平行近邻和分离包围盒不误报', () => {
    expect(segmentsOverlap({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0.2 }, { x: 2, y: 0.2 })).toBe(false)
    expect(segmentsOverlap({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1.2, y: 0 }, { x: 2.2, y: 1 })).toBe(false)
  })

  it('真实交叉和共线重叠正确命中', () => {
    expect(segmentsOverlap({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(true)
    expect(segmentsOverlap({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 })).toBe(true)
  })
})
