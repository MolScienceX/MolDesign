import { describe, expect, it } from 'vitest'
import { bondIdMapByEndpoints, coordinateIdMap, mapSelectionHighlights, mapSelectionOverrides } from '../../packages/core/src/services/document/documentClipboard'

describe('剪贴板真实 ID 映射', () => {
  it('乱序选区按 structSelected 出参映射，而非数组下标', () => {
    const selection = { atoms: [5, 2], bonds: [8] }
    const maps = { atoms: new Map([[5, 0], [2, 1]]), bonds: new Map([[8, 0]]) }
    const result = mapSelectionOverrides({
      mol: 'mol0', atoms: { 5: '#111111', 2: '#222222' }, bonds: {}, bondWidths: { 8: 3.2 },
    }, selection, maps)
    expect(result.atoms).toEqual({ 0: '#111111', 1: '#222222' })
    expect(result.bondWidths).toEqual({ 0: 3.2 })
    const highlights = mapSelectionHighlights([{ atoms: [5, 2], bonds: [8], kind: 'ring', color: '#123456' }], selection, maps)
    expect(highlights).toEqual([{ atoms: [0, 1], bonds: [0], kind: 'ring', color: '#123456' }])
  })

  it('粘贴按平移后的坐标和键端点建立映射', () => {
    const atoms = coordinateIdMap(
      [{ id: 5, x: 2, y: 1 }, { id: 2, x: 4, y: 1 }],
      [{ id: 12, x: 4, y: 1 }, { id: 11, x: 2, y: 1 }],
    )
    expect([...atoms]).toEqual([[5, 11], [2, 12]])
    const bonds = bondIdMapByEndpoints(
      [{ id: 8, begin: 5, end: 2 }],
      [{ id: 20, begin: 12, end: 11 }],
      atoms,
    )
    expect([...bonds]).toEqual([[8, 20]])
  })
})
