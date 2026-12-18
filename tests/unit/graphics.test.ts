import { describe, expect, it } from 'vitest'
import { bracketPaths, normalizeBracket, segmentHitsRect } from '../../packages/core/src/services/document/graphics'

describe('矢量括号', () => {
  it('规范化反向拖拽并共享三类路径', () => {
    const bracket = normalizeBracket({ id: 'b1', kind: 'square', x1: 8, y1: 6, x2: 2, y2: 1 })
    expect(bracket).toMatchObject({ x1: 2, y1: 1, x2: 8, y2: 6 })
    expect(bracketPaths(bracket)).toHaveLength(2)
    expect(bracketPaths({ ...bracket, kind: 'round' })[0]).toContain('Q')
    expect(bracketPaths({ ...bracket, kind: 'curly' })).toHaveLength(2)
  })

  it('快速指针线段跨过括号时也能命中', () => {
    const rect = { minX: 10, minY: 10, maxX: 20, maxY: 30 }
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 40, y: 20 }, rect)).toBe(true)
    expect(segmentHitsRect({ x: 0, y: 50 }, { x: 40, y: 50 }, rect)).toBe(false)
  })
})
