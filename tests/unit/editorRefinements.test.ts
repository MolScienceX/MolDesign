import { describe, expect, it } from 'vitest'
import { normalizedSelection } from '../../packages/core/src/ketcher/editorSelection'
import { alignmentOffsets, distributionOffsets } from '../../packages/core/src/services/canvas/alignmentGeometry'

const bounds = [
  { minX: 0, maxX: 2, minY: 0, maxY: 2 },
  { minX: 6, maxX: 8, minY: 4, maxY: 6 },
  { minX: 12, maxX: 16, minY: 10, maxY: 12 },
]

describe('1.4.2 选区与排列几何', () => {
  it('为 Ketcher structSelected 补齐全部分组键', () => {
    const selection = normalizedSelection({ atoms: [1], bonds: [2] })
    expect(selection.rxnArrows).toEqual([])
    expect(selection.rxnPluses).toEqual([])
    expect(selection.texts).toEqual([])
    expect(selection.multitailArrows).toEqual([])
    expect(selection.atoms).toEqual([1])
  })

  it('按对象包围盒对齐中心而非原子点', () => {
    expect(alignmentOffsets(bounds.slice(0, 2), 'center')).toEqual([{ dx: 3, dy: 0 }, { dx: -3, dy: 0 }])
    expect(() => alignmentOffsets(bounds.slice(0, 1), 'left')).toThrow('对齐需要至少两个独立对象')
  })

  it('分布使相邻包围盒间距相等', () => {
    expect(distributionOffsets(bounds, 'horizontal')).toEqual([{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }, { dx: 0, dy: 0 }])
    expect(() => distributionOffsets(bounds.slice(0, 2), 'vertical')).toThrow('请至少框选 3 个独立对象')
  })
})
