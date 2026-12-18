import { describe, expect, it } from 'vitest'
import { builtInTemplates as templates } from '../../shared/templates'

describe('官方模板离线资源', () => {
  it('保留 Ketcher 3.21.0 的 276 个模板及 MolDesign 的 3 个结构型基团', () => {
    expect(templates).toHaveLength(279)
    expect(new Set(templates.map((template) => template.group)).size).toBe(15)
    expect(templates.filter((template) => template.group !== 'Functional Groups').every((template) => template.builtIn && template.content.includes('M  END'))).toBe(true)
    expect(templates.filter((template) => template.group === 'Functional Groups').every((template) => template.builtIn && template.content.includes('"sgroups"'))).toBe(true)
  })
})
