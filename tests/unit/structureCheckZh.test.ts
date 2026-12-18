import { describe, expect, it } from 'vitest'
import { structureCheckZh } from '../../packages/core/src/services/check/structureCheckZh'

describe('结构检查中文消息', () => {
  it('覆盖 11 类检查并保留数量占位', () => {
    const cases = [
      ['Structure contains atoms with unusual valence: (2)', '化合价异常的原子'],
      ['Structure contains radical atoms: (1)', '自由基原子'],
      ['Structure contains pseudoatoms: (3)', '伪原子'],
      ['Structure contains query features: (4)', '查询特征'],
      ['Structure contains overlapping atoms: (2)', '原子重叠'],
      ['Structure contains overlapping bonds: (1)', '化学键重叠'],
      ['Structure contains R-groups: (2)', 'R 基团'],
      ['Structure contains stereo centers with undefined configuration: (3)', '立体中心'],
      ['Structure has chiral flag issue', '手性标记'],
      ['Structure contains 3D coordinates', '3D 坐标'],
      ['Unsupported R-group definition', 'R 基团'],
    ] as const
    for (const [source, expected] of cases) expect(structureCheckZh(source)).toContain(expected)
    expect(structureCheckZh(cases[0][0])).toContain('2')
  })
})
