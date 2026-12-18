import { describe, expect, it } from 'vitest'
import { builtInTemplates } from '../../shared/templates'
import sourceTemplates from '../../shared/templatesBuiltin.json'
import { templateNamesZh } from '../../shared/templateNamesZh'
import { setSessionLocale } from '../../shared/i18n'
import { templateGroupLabel, templateGroupSearchNames } from '../../shared/templateGroups'
import { defaultTemplateName, pruneRecentTemplates, pushRecentTemplate, resolveTemplateName, searchTemplates, templateDisplayName } from '../../packages/core/src/services/template/templateSearch'
import { createBrowserStore } from '../../shells/web/browserStore'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => { data.delete(key) },
    setItem: (key, value) => { data.set(key, value) },
  } as Storage
}

describe('模板坐标校正', () => {
  it.each(['official-208-guanine', 'official-104-12-crown-4', 'official-106-14-crown-4'])('%s 仅改变二维坐标，原子、键及接入点逐项保持', id => {
    const source = sourceTemplates.find(template => template.id === id)!.content.split('\n')
    const result = builtInTemplates.find(template => template.id === id)!.content.split('\n')
    const n = Number(source[3].slice(0, 3))
    expect(result.slice(0, 4)).toEqual(source.slice(0, 4))
    expect(result.slice(4 + n)).toEqual(source.slice(4 + n))
    expect(result.slice(4, 4 + n).map(row => row.slice(20))).toEqual(source.slice(4, 4 + n).map(row => row.slice(20)))
    const points = result.slice(4, 4 + n).map(row => [Number(row.slice(0, 10)), Number(row.slice(10, 20))])
    for (const row of result.slice(4 + n, 4 + n + Number(result[3].slice(3, 6)))) {
      const i = Number(row.slice(0, 3)) - 1
      const j = Number(row.slice(3, 6)) - 1
      const a = points[i]
      const b = points[j]
      if (id === 'official-208-guanine') {
        // Atoms 1 and 9 are ring NH. Leave the right-hand sector clear for H on both.
        for (const [from, to] of [[i, j], [j, i]]) {
          if (from !== 0 && from !== 8) continue
          const dx = points[to][0] - points[from][0]
          const dy = points[to][1] - points[from][1]
          expect(Math.abs(Math.atan2(dy, dx))).toBeGreaterThan(Math.PI / 4)
        }
      }
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeCloseTo(1, 3)
    }
  })
})

describe('模板中文名与搜索', () => {
  it('279 个内置模板全部有中文名', () => {
    expect(builtInTemplates).toHaveLength(279)
    const missing = builtInTemplates.filter((template) => !templateNamesZh[template.id]?.trim())
    expect(missing.map((template) => template.id)).toEqual([])
  })

  it('中文名按构词法覆盖糖类/氨基酸/双环/冠醚', () => {
    expect(templateNamesZh['official-6-alpha-d-glucopyranose']).toBe('α-D-吡喃葡萄糖')
    expect(templateNamesZh['official-116-ala-d-alanine']).toBe('D-丙氨酸')
    expect(templateNamesZh['official-60-bicyclo-1-1-1-pentane']).toBe('双环[1.1.1]戊烷')
    expect(templateNamesZh['official-104-12-crown-4']).toBe('12-冠-4')
    expect(templateNamesZh['official-218-benzene']).toBe('苯')
  })

  it('搜索匹配中文名、英文名与组名，空查询返回全部', () => {
    expect(searchTemplates(builtInTemplates, '苯').map((template) => template.id)).toContain('official-218-benzene')
    expect(searchTemplates(builtInTemplates, 'benzene').map((template) => template.id)).toContain('official-218-benzene')
    expect(searchTemplates(builtInTemplates, '杂环').every((template) => template.group === 'Heterocyclic Rings')).toBe(true)
    expect(searchTemplates(builtInTemplates, '')).toHaveLength(builtInTemplates.length)
    expect(searchTemplates(builtInTemplates, '不存在的模板')).toEqual([])
  })

  it('自定义模板回退英文名', () => {
    setSessionLocale('zh-CN')
    expect(templateDisplayName({ id: 'custom-1', name: 'My Ring', content: '', created: '', builtIn: false })).toBe('My Ring')
  })

  it('组显示名与搜索别名分离，两种会话都能按芳香族/ Aromatics 命中同一批 ID', () => {
    const aromaticsIds = builtInTemplates.filter((template) => template.group === 'Aromatics').map((template) => template.id)
    expect(aromaticsIds).toHaveLength(18)
    expect(templateGroupSearchNames('Aromatics')).toEqual(['Aromatics', '芳香族'])
    setSessionLocale('zh-CN')
    expect(templateGroupLabel('Aromatics')).toBe('芳香族')
    const zhByChinese = searchTemplates(builtInTemplates, '芳香族').map((template) => template.id)
    const zhByEnglish = searchTemplates(builtInTemplates, 'Aromatics').map((template) => template.id)
    setSessionLocale('en')
    expect(templateGroupLabel('Aromatics')).toBe('Aromatics')
    const enByChinese = searchTemplates(builtInTemplates, '芳香族').map((template) => template.id)
    const enByEnglish = searchTemplates(builtInTemplates, 'Aromatics').map((template) => template.id)
    expect(zhByChinese).toEqual(aromaticsIds)
    expect(zhByEnglish).toEqual(aromaticsIds)
    expect(enByChinese).toEqual(aromaticsIds)
    expect(enByEnglish).toEqual(aromaticsIds)
    setSessionLocale('zh-CN')
  })

  it('英文显示内置英文名，自定义中文/混合名保留原文', () => {
    const benzene = builtInTemplates.find((template) => template.id === 'official-218-benzene')!
    setSessionLocale('en')
    expect(templateDisplayName(benzene)).toBe('Benzene')
    expect(templateDisplayName({ id: 'custom-zh', name: '我的环', content: '', created: '', builtIn: false })).toBe('我的环')
    expect(templateDisplayName({ id: 'custom-mixed', name: 'My 环 A', content: '', created: '', builtIn: false })).toBe('My 环 A')
    expect(searchTemplates(builtInTemplates, '苯').map((template) => template.id)).toContain('official-218-benzene')
    setSessionLocale('zh-CN')
    expect(templateDisplayName(benzene)).toBe('苯')
  })

  it('新建默认名随语言生成，显式名字和已存名字不变', () => {
    const date = new Date('2026-12-06T08:00:00Z')
    setSessionLocale('en')
    expect(defaultTemplateName(date)).toMatch(/^My template /)
    expect(resolveTemplateName(undefined, date)).toBe(defaultTemplateName(date))
    expect(resolveTemplateName('文献 α', date)).toBe('文献 α')
    expect(templateDisplayName({ id: 'custom-old', name: '我的模板 2026/1/1 08:00:00', content: '', created: '', builtIn: false })).toBe('我的模板 2026/1/1 08:00:00')
    setSessionLocale('zh-CN')
    expect(defaultTemplateName(date)).toMatch(/^我的模板 /)
    expect(resolveTemplateName('My Ring', date)).toBe('My Ring')
  })
})

describe('最近使用模板', () => {
  it('去重、置顶并截断到 8 个', () => {
    let list: string[] = []
    for (const id of ['a', 'b', 'c']) list = pushRecentTemplate(list, id)
    expect(list).toEqual(['c', 'b', 'a'])
    list = pushRecentTemplate(list, 'a')
    expect(list).toEqual(['a', 'c', 'b'])
    for (let index = 0; index < 12; index += 1) list = pushRecentTemplate(list, `x${index}`)
    expect(list).toHaveLength(8)
    expect(list[0]).toBe('x11')
  })

  it('清理已删除模板的 stale id', () => {
    expect(pruneRecentTemplates(['a', 'b', 'c'], new Set(['a', 'c']))).toEqual(['a', 'c'])
  })

  it('browserStore 旧数据没有 recentTemplates 时按空数组读取', async () => {
    const storage = memoryStorage()
    storage.setItem('moldesign:store:preferences', JSON.stringify({ gridEnabled: true }))
    const store = createBrowserStore(storage)
    expect(await store.getRecentTemplates()).toEqual([])
    await store.setRecentTemplates(['a', 'a', 'b'])
    expect(await store.getRecentTemplates()).toEqual(['a', 'b'])
  })
})
