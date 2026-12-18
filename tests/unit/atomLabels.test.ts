import { describe, expect, it } from 'vitest'
import { classifyAtomLabel, isElementLabel, isGenericLabel, terminalAtomSymbol } from '../../packages/core/src/services/canvas/atomLabels'

describe('原子标签三层判定', () => {
  it('周期表元素', () => {
    expect(classifyAtomLabel('N')).toBe('element')
    expect(classifyAtomLabel('Cl')).toBe('element')
    expect(isElementLabel('H')).toBe(true)
  })

  it('上游 Generics 缩写', () => {
    expect(classifyAtomLabel('A')).toBe('generic')
    expect(classifyAtomLabel('Q')).toBe('generic')
    expect(isGenericLabel('AH')).toBe(true)
  })

  it('自定义标签与空串', () => {
    expect(classifyAtomLabel('Xx')).toBe('custom')
    expect(classifyAtomLabel('')).toBe('custom')
    expect(classifyAtomLabel('  N  ')).toBe('element')
  })
})

it('识别单键末端基团的化学元素，包括 Unicode 下标及两种书写方向', () => {
  for (const text of ['CH₃', 'H3C', 'Me']) expect(terminalAtomSymbol(text)).toBe('C')
  for (const text of ['OH', 'HO']) expect(terminalAtomSymbol(text)).toBe('O')
  for (const text of ['NH₂', 'H2N']) expect(terminalAtomSymbol(text)).toBe('N')
  for (const text of ['COOH', 'Xx', 'toString', '']) expect(terminalAtomSymbol(text)).toBeUndefined()
})
