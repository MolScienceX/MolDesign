import { describe, expect, it } from 'vitest'
import { fixture } from '../../packages/core/src/ketcher/testFixtures'
import { functionalGroupTemplates } from '../../shared/functionalGroups'
import { builtInTemplates } from '../../shared/templates'

describe('结构型基团资源', () => {
  it.each([
    ['group-me', 'Me', 1, 0],
    ['group-et', 'Et', 2, 1],
    ['group-ph', 'Ph', 6, 6],
  ] as const)('%s 保留缩写的真实内部结构', (id, label, atoms, bonds) => {
    const template = functionalGroupTemplates.find((item) => item.id === id)!
    const struct = fixture.deserialize(template.content)
    expect(struct.atoms.size).toBe(atoms)
    expect(struct.bonds.size).toBe(bonds)
    expect(struct.sgroups.size).toBe(1)
    const sgroup = struct.sgroups.get(0)!
    expect(sgroup.type).toBe('SUP')
    expect(sgroup.data.name).toBe(label)
    expect(sgroup.data.expanded).toBe(false)
    expect(sgroup.atoms).toHaveLength(atoms)
  })

  it('新增资源与上游模板 ID 不冲突', () => {
    const ids = builtInTemplates.map((template) => template.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
