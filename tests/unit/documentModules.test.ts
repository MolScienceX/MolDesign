import { describe, expect, it } from 'vitest'
import { bracketsWithinSelection, mapClipboardOverrides, mapSelectionHighlights, mapSelectionOverrides, translateBrackets, translateKet } from '../../packages/core/src/services/document/documentClipboard'
import { toggleBondWidths } from '../../packages/core/src/services/document/documentPresentation'
import { parseDocumentSource } from '../../packages/core/src/services/document/documentLifecycle'

describe('文档拆分后的纯函数模块', () => {
  it('跨图粘贴的标签格式只标到新增原子，旧编号不得覆盖目标图稿', () => {
    const label = { fontFamily: 'Calibri', underline: true }
    const source = { mol: 'mol0', atoms: {}, bonds: {}, atomLabels: { 0: label, 2: label } }
    const next = mapClipboardOverrides(source, { atoms: new Map([[0, 8]]), bonds: new Map() })
    expect(next.atomLabels).toEqual({ 8: label })
  })

  it('平移 KET 与括号并重映射颜色、线宽和 ID', () => {
    const ket = JSON.stringify({ root: { nodes: [{ type: 'molecule', atoms: [{ location: [1, 2, 0] }] }] } })
    expect(JSON.parse(translateKet(ket, 3, -1)).root.nodes[0].atoms[0].location).toEqual([4, 1, 0])
    expect(translateBrackets([{ id: 'b', kind: 'square', x1: 1, y1: 2, x2: 3, y2: 4 }], 3, -1)[0]).toMatchObject({ x1: 4, y1: 1, x2: 6, y2: 3 })
    const maps = { atoms: new Map([[2, 7]]), bonds: new Map([[3, 8]]) }
    const mapped = mapClipboardOverrides({ mol: 'mol0', atoms: { 2: '#123456' }, bonds: { 3: '#abcdef' }, bondWidths: { 3: 3.2 } }, maps)
    expect(mapped.atoms[7]).toBe('#123456')
    expect(mapped.bonds[8]).toBe('#abcdef')
    expect(mapped.bondWidths?.[8]).toBe(3.2)
  })

  it('跨图粘贴的标签格式只标到新增原子，旧编号不得覆盖目标图稿', () => {
    const label = { fontFamily: 'Calibri', underline: true }
    const source = { mol: 'mol0', atoms: {}, bonds: {}, atomLabels: { 0: label, 2: label } }
    const next = mapClipboardOverrides(source, { atoms: new Map([[0, 8]]), bonds: new Map() })
    expect(next.atomLabels).toEqual({ 8: label })
  })

  it('平移 KET 时兼容 $ref 形态（Ketcher 3.x 实际输出）', () => {
    const ket = JSON.stringify({
      root: { nodes: [{ $ref: 'mol0' }] },
      mol0: { type: 'molecule', atoms: [{ location: [1, 2, 0] }] },
    })
    expect(JSON.parse(translateKet(ket, 3, -1)).mol0.atoms[0].location).toEqual([4, 1, 0])
  })

  it('提供一致的加粗切换', () => {
    const overrides = { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }
    const bold = toggleBondWidths(overrides, [4])
    expect(bold.bondWidths?.[4]).toBe(3.2)
    expect(toggleBondWidths(bold, [4]).bondWidths?.[4]).toBeUndefined()
  })

  it('CDX 的二进制文件和旧版 Base64 文本文档产生相同引擎输入', () => {
    const content = btoa('VjCD0100' + String.fromCharCode(0, 255))
    for (const encoded of [content, btoa(content)]) {
      expect(parseDocumentSource({ path: 'molecule.cdx', content: encoded, encoding: 'base64' }, 'mold').sourceContent).toBe(content)
    }
  })

  it.each([['empty.CDX', ''], ['invalid.cdx', btoa('invalid document')], ['empty.cdxml', ' '], ['smiles.CDXML', 'CCO']])('拒绝空白或伪装成 ChemDraw 的文件 %s', (path, content) => {
    expect(() => parseDocumentSource({ path, content }, 'mold')).toThrow(/ChemDraw/)
  })

  it('非容器文档保持原始内容', () => {
    const result = parseDocumentSource({ path: 'structure.mol', content: 'mol-content' }, 'mold')
    expect(result.sourceContent).toBe('mol-content')
    expect(result.highlights).toEqual([])
    expect(result.brackets).toEqual([])
  })
})


describe('选区复制呈现映射', () => {
  it('按子集新 ID 保留选区颜色、键宽、高亮和范围内括号', () => {
    const overrides = mapSelectionOverrides({
      mol: 'mol0',
      atoms: { 4: '#ff0000', 8: '#00ff00' },
      bonds: { 6: '#0000ff' },
      bondWidths: { 6: 3.2 },
    }, { atoms: [8, 4], bonds: [6] }, { atoms: new Map([[8, 0], [4, 1]]), bonds: new Map([[6, 0]]) })
    expect(overrides).toMatchObject({ atoms: { 0: '#00ff00', 1: '#ff0000' }, bonds: { 0: '#0000ff' }, bondWidths: { 0: 3.2 } })
    const highlights = mapSelectionHighlights([
      { atoms: [8, 4], color: '#ffffff', kind: 'glow' },
      { atoms: [3], color: '#000000', kind: 'glow' },
    ], { atoms: [8, 4] }, { atoms: new Map([[8, 0], [4, 1]]), bonds: new Map() })
    expect(highlights).toEqual([{ atoms: [0, 1], color: '#ffffff', kind: 'glow' }])
    expect(bracketsWithinSelection([
      { id: 'inside', kind: 'square', x1: 8, y1: 1, x2: 10, y2: 3 },
      { id: 'outside', kind: 'square', x1: 30, y1: 30, x2: 32, y2: 32 },
    ], [{ x: 8, y: 1 }, { x: 9, y: 3 }]).map((bracket) => bracket.id)).toEqual(['inside'])
  })
})
