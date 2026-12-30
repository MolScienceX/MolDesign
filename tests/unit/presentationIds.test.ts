import { fixture } from '../../packages/core/src/ketcher/testFixtures'
type Struct = ReturnType<typeof fixture.empty>
import { describe, expect, it } from 'vitest'
import { alignFromKet, alignToKet, buildStructIdMap, remapPresentation } from '../../packages/core/src/services/document/presentationIds'

const serializer = fixture

function addAtom(struct: Struct, label: string, x: number, y: number) {
  return struct.atoms.add(fixture.atom({ label, pp: fixture.point(x, y) } as never))
}

function bond(struct: Struct, begin: number, end: number) {
  struct.bonds.add(fixture.bond({ type: fixture.bondTypes.SINGLE, begin, end } as never))
}

function appendedOxygen() {
  const structure = serializer.deserialize(JSON.stringify({
    root: { nodes: [{ $ref: 'mol0' }, { $ref: 'mol1' }] },
    mol0: {
      type: 'molecule',
      atoms: [0, 1, 2].map((x) => ({ label: 'C', location: [x, 0, 0] })),
      bonds: [{ type: 1, atoms: [0, 1] }, { type: 1, atoms: [1, 2] }],
    },
    mol1: {
      type: 'molecule',
      atoms: [5, 6].map((x) => ({ label: 'N', location: [x, 0, 0] })),
      bonds: [{ type: 1, atoms: [0, 1] }],
    },
  }))
  const oxygen = addAtom(structure, 'O', 0, 1)
  structure.atoms.get(oxygen)!.fragment = structure.atoms.get(0)!.fragment
  bond(structure, 0, oxygen)
  return structure
}

describe('S01.8 呈现数据编号', () => {
  it('追加到第一个分子时按 KET 序保存颜色，并在读回时还原编辑器编号', () => {
    const structure = appendedOxygen()
    const ket = serializer.serialize(structure)
    const source = { overrides: { mol: 'mol0', atoms: { 3: 'blue', 5: 'red' }, bonds: {} }, highlights: [] }

    const aligned = alignToKet(structure, ket, source)

    expect(aligned.overrides.atoms).toEqual({ 4: 'blue', 3: 'red' })
    expect(aligned.dropped).toBe(0)
    expect(alignFromKet(ket, structure, aligned).overrides.atoms).toEqual(source.overrides.atoms)
  })

  it('标签样式跟随真实原子映射、保存和恢复', () => {
    const structure = appendedOxygen()
    const ket = serializer.serialize(structure)
    const style = { fontFamily: 'Times New Roman', color: '#841f78', underline: true }
    const source = { overrides: { mol: 'mol0', atoms: {}, bonds: {}, atomLabels: { 5: style } }, highlights: [] }
    const aligned = alignToKet(structure, ket, source)
    expect(aligned.overrides.atomLabels).toEqual({ 3: style })
    expect(alignFromKet(ket, structure, aligned).overrides.atomLabels).toEqual({ 5: style })
  })

  it('删除留下空号的原子按坐标映射到压缩后的 KET 序', () => {
    const structure = appendedOxygen()
    structure.atoms.delete(1)
    for (const [id, edge] of structure.bonds) {
      if (edge.begin === 1 || edge.end === 1) structure.bonds.delete(id)
    }
    const restored = serializer.deserialize(serializer.serialize(structure))

    const ids = buildStructIdMap(structure, restored)

    expect([...ids.atoms]).toEqual([[0, 0], [2, 2], [3, 3], [4, 4], [5, 1]])
    expect(ids.unmatchedAtoms).toBe(0)
    expect(ids.unmatchedBonds).toBe(0)
  })

  it('对齐键色、键宽和高亮的原子与键编号', () => {
    const structure = appendedOxygen()
    const ket = serializer.serialize(structure)
    const source = {
      overrides: { mol: 'mol0', atoms: {}, bonds: { 3: 'red' }, bondWidths: { 3: 4 } },
      highlights: [{ atoms: [0, 5], bonds: [3], color: 'blue', kind: 'glow' as const }],
    }

    const aligned = alignToKet(structure, ket, source)

    expect(aligned.overrides.bonds).toEqual({ 2: 'red' })
    expect(aligned.overrides.bondWidths).toEqual({ 2: 4 })
    expect(aligned.highlights).toEqual([{ atoms: [0, 3], bonds: [2], color: 'blue', kind: 'glow' }])
    expect(aligned.dropped).toBe(0)
  })

  it.each(['O', 'N'])('重叠原子按邻居区分，第二个邻居是 %s', (second) => {
    const from = fixture.empty()
    const to = fixture.empty()
    for (const struct of [from, to]) {
      addAtom(struct, 'C', 0, 0)
      addAtom(struct, 'C', 0, 0)
      addAtom(struct, 'N', 1, 0)
      addAtom(struct, second, -1, 0)
    }
    bond(from, 0, 2)
    bond(from, 1, 3)
    bond(to, 1, 2)
    bond(to, 0, 3)

    const maps = buildStructIdMap(from, to)
    const remapped = remapPresentation({
      overrides: { mol: 'mol0', atoms: { 0: 'blue' }, bonds: {} },
      highlights: [{ atoms: [0], color: 'red' }],
    }, maps)

    if (second === 'O') {
      expect(maps.atoms.get(0)).toBe(1)
      expect(maps.atoms.get(1)).toBe(0)
      expect(remapped.overrides.atoms).toEqual({ 1: 'blue' })
      expect(remapped.dropped).toBe(0)
    } else {
      expect(maps.unmatchedAtoms).toBe(2)
      expect(maps.unmatchedBonds).toBe(2)
      expect(remapped.overrides.atoms).toEqual({})
      expect(remapped.highlights).toEqual([])
      expect(remapped.dropped).toBe(2)
    }
  })

  it('能在相邻格中匹配坐标相差 0.0004 的原子', () => {
    const from = fixture.empty()
    const to = fixture.empty()
    addAtom(from, 'N', 1.0004, 2.0004)
    addAtom(to, 'N', 1.0008, 2.0008)
    expect([...buildStructIdMap(from, to).atoms]).toEqual([[0, 0]])
  })

  it('损坏文档只剩通用载荷时丢弃无法对应的呈现记录', () => {
    const result = alignFromKet('MOL/RXN fallback', fixture.empty(), {
      overrides: { mol: 'mol0', atoms: { 0: 'blue' }, bonds: {} },
      highlights: [{ atoms: [0], color: 'red' }],
    })

    expect(result.overrides.atoms).toEqual({})
    expect(result.highlights).toEqual([])
    expect(result.dropped).toBe(2)
  })

  it('在 200 ms 内映射 1000 个原子及其键', () => {
    const from = fixture.empty()
    const to = fixture.empty()
    for (let id = 0; id < 1000; id++) {
      addAtom(from, 'C', id, 0)
      addAtom(to, 'C', 999 - id, 0)
      if (id > 0) {
        bond(from, id - 1, id)
        bond(to, id - 1, id)
      }
    }
    const start = performance.now()
    const result = buildStructIdMap(from, to)
    const duration = performance.now() - start
    console.log('S01.8 1000 atoms mapping (ms)', duration)
    expect(result.atoms.size).toBe(1000)
    expect(result.atoms.get(0)).toBe(999)
    expect(result.bonds.size).toBe(999)
    expect(duration).toBeLessThan(200)
  })
})
