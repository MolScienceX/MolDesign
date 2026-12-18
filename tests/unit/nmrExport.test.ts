import { describe, expect, it } from 'vitest'
import { composeNmrSvg, formatPeakTable } from '../../packages/core/src/services/nmr/nmrExport'
import type { NmrPrediction, NmrSignal } from '../../packages/core/src/services/nmr/src'

function signal(overrides: Partial<NmrSignal>): NmrSignal {
  return {
    id: 's1', atomIndices: [0], delta: 7.36, tier: 1, sphere: 2,
    stat: { ncs: 12, range: 0.2 }, integral: 1, labile: false,
    ...overrides,
  } as NmrSignal
}

function prediction(signals: NmrSignal[]): NmrPrediction {
  return {
    nucleus: '1H',
    signals,
    displayMolfile: '',
    meta: { engineVersion: '1.0.0', databaseVersion: '2026-03' },
  } as unknown as NmrPrediction
}

describe('NMR 导出', () => {
  it('峰表：delta=null 输出 —，stat=null 记 0，活泼氢附提示', () => {
    const text = formatPeakTable(prediction([
      signal({ id: 'a', delta: 7.36, tier: 1 }),
      signal({ id: 'b', delta: null, tier: 3, stat: null, labile: true, sphere: 4 }),
      signal({ id: 'c', delta: 2.1, tier: 2, labile: false }),
    ]))
    const lines = text.split('\n')
    expect(lines[0]).toBe('序号\tδ (ppm)\t可信度\t匹配层\t样本数\t备注')
    expect(lines[1]).toBe('1\t7.36\t高\t2\t12\t')
    expect(lines[2]).toBe('2\t—\t低\t4\t0\t活泼氢，仅供参考')
    expect(lines[3]).toBe('3\t2.10\t中\t2\t12\t')
  })

  it('组合 SVG：外层显式尺寸/viewBox、两个子图、内联样式与许可脚注、无 active 状态', () => {
    const svg = composeNmrSvg(prediction([signal({})]))
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="900" height="\d+" viewBox="0 0 900 \d+">/)
    expect((svg.match(/<svg /g) ?? []).length).toBe(2)
    expect(svg).toContain('<style>')
    expect(svg).toContain('.nmr-axis { fill: none; stroke: #727b86; stroke-width: 1; }')
    expect(svg).toContain('.nmr-spectrum-line { fill: none; stroke: #263746; stroke-width: 1; }')
    expect(svg).toContain('.nmr-peak { opacity: .75; stroke-width: 1.5; }')
    expect(svg).toContain('Data: NMRShiftDB 2026-03 · nmrshiftdb2 Database License')
    expect(svg).not.toContain('active')
    expect(svg).not.toContain('class="nmr-peak active"')
  })

  it('组合 SVG 能嵌入结构子图并保留其 viewBox', () => {
    const structure = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><path d="M0 0L10 10" fill="none" stroke="#000"/></svg>'
    const svg = composeNmrSvg(prediction([signal({})]), structure)
    expect((svg.match(/<svg /g) ?? []).length).toBe(3)
    expect(svg).toContain('viewBox="0 0 100 60"')
    expect(svg).toContain('x="20" y="46" width="860" height="240"')
  })
})
