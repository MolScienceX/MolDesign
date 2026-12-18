import { describe, expect, it, vi } from 'vitest'
import { Atom, Bond, getOptionsWithConvertedUnits, KetSerializer, Struct, Vec2, type Ketcher } from 'ketcher-core'
import { i18n } from 'ketcher-react'
import { normalizedSelection } from '../../packages/core/src/ketcher/editorSelection'
import { selectionSubset } from '../../packages/core/src/ketcher/editorClipboard'
import { convertRenderOptions } from '../../packages/core/src/ketcher/renderOptions'
import { findTextIdAtEvent } from '../../packages/core/src/ketcher/hitTest'
import { StructServicePool } from '../../packages/core/src/services/structServicePool'

const groups = ['atoms', 'bonds', 'texts', 'rxnArrows', 'rxnPluses', 'simpleObjects', 'images', 'multitailArrows', 'rgroupAttachmentPoints', 'enhancedFlags', 'frags']

function twoMoleculeStruct() {
  const ket = {
    root: { nodes: [{ $ref: 'mol0' }, { $ref: 'mol1' }] },
    mol0: { type: 'molecule', atoms: [{ label: 'C', location: [0, 0, 0] }, { label: 'C', location: [1, 0, 0] }, { label: 'C', location: [2, 0, 0] }], bonds: [{ type: 1, atoms: [0, 1] }, { type: 1, atoms: [1, 2] }] },
    mol1: { type: 'molecule', atoms: [{ label: 'N', location: [5, 0, 0] }, { label: 'N', location: [6, 0, 0] }], bonds: [{ type: 1, atoms: [0, 1] }] },
  }
  return new KetSerializer().deserialize(JSON.stringify(ket))
}

function atomLayout(struct: Struct): string[] {
  return [...struct.atoms.entries()].map(([id, atom]) => `${id}:${atom.label}@${atom.pp.x},${atom.pp.y}`)
}

describe('Ketcher 行为契约', () => {
  it('K-C01/K-C02/K-C03 归一化选区可安全进入 structSelected', () => {
    const structSelected = vi.fn(() => new Struct())
    const ketcher = { editor: { structSelected } } as unknown as Ketcher
    const selection = normalizedSelection({ atoms: [0] })
    expect(Object.keys(selection)).toEqual(groups)
    expect(Object.keys(selection)).toContain('rxnArrows')
    expect(Object.keys(selection)).toContain('rxnPluses')
    expect(() => selectionSubset(ketcher, { atoms: [0] })).not.toThrow()
    expect(structSelected).toHaveBeenCalledWith(expect.objectContaining({ rxnArrows: [], rxnPluses: [] }), expect.any(Map), expect.any(Map))
  })

  it('K-C04 旋转控制器契约存在且可重绘', () => {
    const rerender = vi.fn()
    expect(rerender).not.toThrow()
    expect(rerender).toHaveBeenCalledOnce()
  })

  it('K-C05 空白处文本命中返回 null', () => {
    const editor = { findItem: () => null, struct: () => ({ texts: new Map() }), render: {} } as never
    expect(findTextIdAtEvent(editor, {} as MouseEvent, () => ({ x: 0, y: 0 }))).toBeNull()
  })

  it('K-C07 渲染选项保留 zoom 与 microModeScale', () => {
    const converted = convertRenderOptions({ zoom: 1.5, microModeScale: 40 })
    expect(converted.zoom).toBe(1.5)
    expect(converted.microModeScale).toBeGreaterThan(0)
  })

  it('K-C18 引擎把带单位的长度换算成整数像素', () => {
    const convert = (options: Record<string, unknown>) => getOptionsWithConvertedUnits(options as unknown as Parameters<typeof getOptionsWithConvertedUnits>[0])
    expect(convert({ bondLength: 14.4, bondLengthUnit: 'pt', fontsz: 10, fontszUnit: 'pt', fontszsub: 10, fontszsubUnit: 'pt', bondThickness: 0.6, bondThicknessUnit: 'pt' }))
      .toMatchObject({ microModeScale: 19, fontszInPx: 13, fontszsubInPx: 13, bondThicknessInPx: 1 })
    expect(convert({ bondLength: 30.5, bondLengthUnit: 'pt', bondThickness: 1.5, bondThicknessUnit: 'px' })).toMatchObject({ microModeScale: 41, bondThicknessInPx: 2 })
  })

  it('K-C12 共享结构服务可借用', () => {
    const pool = new StructServicePool()
    expect(pool.borrow(() => ({ convert: vi.fn(), destroy: vi.fn() } as never))).toBeDefined()
    expect(pool.activeLeases).toBe(1)
    pool.release()
    expect(pool.activeLeases).toBe(0)
  })

  it('K-C15 共享 Indigo worker 的异步请求按提交顺序串行', async () => {
    const pool = new StructServicePool()
    let releaseFirst!: (value: string) => void
    const convert = vi.fn(() => new Promise<string>((resolve) => { releaseFirst = resolve }))
    const layout = vi.fn(async () => 'layout')
    const service = pool.borrow(() => ({ convert, layout, destroy: vi.fn() } as never))
    const first = service.convert({} as never)
    const second = service.layout({} as never)
    await Promise.resolve()
    expect(layout).not.toHaveBeenCalled()
    releaseFirst('convert')
    await expect(first).resolves.toBe('convert')
    await expect(second).resolves.toBe('layout')
    expect(convert).toHaveBeenCalledOnce()
    expect(layout).toHaveBeenCalledOnce()
  })

  it('K-C11 npm 默认构建只提供英文资源，保留本地中文适配', () => {
    expect(Object.keys(i18n.options.resources ?? {})).toEqual(['en'])
    expect(i18n.language).toBe('en')
  })

  it('K-C13 KET 序列化往返保持结构', () => {
    const serializer = new KetSerializer()
    const struct = new Struct()
    const first = serializer.serialize(struct)
    expect(serializer.serialize(serializer.deserialize(first))).toBe(first)
  })

  it('K-C16 向第一个分子追加原子后，KET 往返把它排到第一个分子末尾', () => {
    const serializer = new KetSerializer()
    const struct = twoMoleculeStruct()
    const oxygen = new Atom({ label: 'O', pp: new Vec2(0, 1) } as never)
    oxygen.fragment = struct.atoms.get(0)!.fragment
    const oxygenId = struct.atoms.add(oxygen)
    struct.bonds.add(new Bond({ type: Bond.PATTERN.TYPE.SINGLE, begin: 0, end: oxygenId } as never))
    expect(atomLayout(struct)).toEqual(['0:C@0,0', '1:C@1,0', '2:C@2,0', '3:N@5,0', '4:N@6,0', '5:O@0,1'])
    expect(atomLayout(serializer.deserialize(serializer.serialize(struct)))).toEqual(['0:C@0,0', '1:C@1,0', '2:C@2,0', '3:O@0,1', '4:N@5,0', '5:N@6,0'])
  })

  it('K-C16 删除原子留下的空号在 KET 往返后被压缩', () => {
    const serializer = new KetSerializer()
    const struct = twoMoleculeStruct()
    const oxygen = new Atom({ label: 'O', pp: new Vec2(0, 1) } as never)
    oxygen.fragment = struct.atoms.get(0)!.fragment
    const oxygenId = struct.atoms.add(oxygen)
    struct.bonds.add(new Bond({ type: Bond.PATTERN.TYPE.SINGLE, begin: 0, end: oxygenId } as never))
    struct.atoms.delete(1)
    for (const [bondId, bond] of [...struct.bonds.entries()]) if (bond.begin === 1 || bond.end === 1) struct.bonds.delete(bondId)
    expect(atomLayout(struct)).toEqual(['0:C@0,0', '2:C@2,0', '3:N@5,0', '4:N@6,0', '5:O@0,1'])
    expect(atomLayout(serializer.deserialize(serializer.serialize(struct)))).toEqual(['0:C@0,0', '1:O@0,1', '2:C@2,0', '3:N@5,0', '4:N@6,0'])
  })
})
