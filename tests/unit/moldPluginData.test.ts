import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { verifyMoleculeBindings, requireCurrentMolecule } from '../../packages/core/src/services/document/mold/structureBinding'
import { binaryPlugin, conformers, coordinates, sampleKet, sampleMold } from '../fixtures/pluginMold'

describe('插件成果的保留和结构关联', () => {
  it('二维包和扩展包均写 v2，未识别的版本、元信息和二进制成员逐字节保留', () => {
    expect(parseMoldContainer(sampleMold(sampleKet, [])).manifest.formatVersion).toBe(2)
    const original = parseMoldContainer(sampleMold())
    expect(original.manifest.formatVersion).toBe(2)
    expect(original.warnings).toEqual([])
    const source = JSON.parse(sampleKet)
    source.root.nodes.push({ type: 'text', content: '新标题' })
    source.mol0.atoms.forEach((atom: { location: number[] }) => { atom.location[0] += 8 })
    source.mol0.atoms[1].color = '#abc'
    source.mol0.stereoFlagPosition = { x: 5, y: 7, z: 0 }
    const saved = parseMoldContainer(sampleMold(JSON.stringify(source), original.pluginData))
    expect(saved.pluginData).toEqual(original.pluginData)
    expect(saved.warnings).toEqual([])
    const hashes = (doc: typeof saved) => doc.manifest.members.filter(({ name }) => name.startsWith('plugins/'))
    expect(hashes(saved)).toEqual(hashes(original))
    expect(() => requireCurrentMolecule(saved.ket, conformers().descriptor)).not.toThrow()
  })

  it('元素、键级、立体、原子顺序改变或目标歧义都保留数据并要求复核', () => {
    const group = conformers()
    const base = JSON.parse(sampleKet)
    for (const molecule of [
      { ...base.mol0, atoms: [{ ...base.mol0.atoms[0], label: 'N' }, base.mol0.atoms[1]] },
      { ...base.mol0, atoms: [...base.mol0.atoms].reverse() },
      { ...base.mol0, bonds: [{ atoms: [0, 1], type: 2 }] },
      { ...base.mol0, bonds: [{ atoms: [0, 1], type: 1, stereo: 1 }] },
    ]) {
      const ket = JSON.stringify({ ...base, mol0: molecule })
      const saved = parseMoldContainer(sampleMold(ket, [group]))
      expect(saved.pluginData).toEqual([group])
      expect(saved.recoveryCopy).toBe(false)
      expect(saved.warnings.join()).toContain('待复核')
      expect(() => requireCurrentMolecule(ket, group.descriptor)).toThrow('待复核')
    }
    const duplicate = JSON.stringify({ ...base, mol1: base.mol0, root: { nodes: [{ $ref: 'mol0' }, { $ref: 'mol1' }] } })
    expect(verifyMoleculeBindings(duplicate)(group.descriptor.binding)).toBe(false)
    expect(verifyMoleculeBindings(sampleKet)({ algorithm: 'future' })).toBe(false)
  })

  it('损坏、不完整或未登记的扩展进入副本恢复，完好的其他插件独立保留', () => {
    for (const kind of ['corrupt', 'missing', 'unlisted', 'owner', 'duplicate']) {
      const files = unzipSync(sampleMold())
      const manifest = JSON.parse(strFromU8(files['manifest.json']))
      if (kind === 'corrupt') files[coordinates][0] ^= 1
      if (kind === 'missing') delete files[coordinates]
      if (kind === 'unlisted') manifest.members = manifest.members.filter((m: { name: string }) => m.name !== coordinates)
      const descriptor = manifest.extensions.plugins.find((p: { id: string }) => p.id === conformers().descriptor.id)
      if (kind === 'owner') descriptor.members = binaryPlugin.descriptor.members
      if (kind === 'duplicate') manifest.extensions.plugins.push(descriptor)
      files['manifest.json'] = strToU8(JSON.stringify(manifest))
      const recovered = parseMoldContainer(zipSync(files))
      expect(recovered.ket).toBe(sampleKet)
      expect(recovered.recoveryCopy).toBe(true)
      expect(recovered.pluginData).toEqual([binaryPlugin])
    }
  })
  it('写入器拒绝跨命名空间、重复成员和遗漏的数据', () => {
    for (const members of [[coordinates, coordinates], ['content.ket'], ['plugins/example.notes/../x'], ['plugins/example.notes/missing']]) {
      const bad = { ...binaryPlugin, descriptor: { ...binaryPlugin.descriptor, members } }
      expect(() => sampleMold(sampleKet, [bad])).toThrow('插件文档数据')
    }
  })
})
