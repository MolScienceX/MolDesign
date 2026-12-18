import { templateGroupSearchNames } from '../../../../../shared/templateGroups'
import { templateNamesZh } from '../../../../../shared/templateNamesZh'
import { message, sessionLocale } from '../../../../../shared/i18n'
import type { TemplateRecord } from '../../../../../shared/templates'

export const RECENT_TEMPLATE_LIMIT = 8

/** 新建模板默认名随当前界面语言与日期显示；用户显式传入的名字始终优先。 */
export function defaultTemplateName(date = new Date()): string {
  const locale = sessionLocale() === 'en' ? 'en-US' : 'zh-CN'
  return message('template.defaultName').replace('{date}', date.toLocaleString(locale))
}

export function resolveTemplateName(name: string | undefined, date = new Date()): string {
  const trimmed = name?.trim()
  return trimmed || defaultTemplateName(date)
}

/** 显示名：中文界面用中文名；英文界面用英文原名，避免混排。 */
export function templateDisplayName(template: TemplateRecord): string {
  if (sessionLocale() === 'en') return template.name
  return templateNamesZh[template.id] ?? template.name
}

/** 非空查询跨全部模板匹配（英文名、中文名、组中文名），查空返回原列表。 */
export function searchTemplates(templates: TemplateRecord[], query: string): TemplateRecord[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return templates
  return templates.filter((template) => {
    const zh = (templateNamesZh[template.id] ?? template.name).toLowerCase()
    const en = template.name.toLowerCase()
    const display = templateDisplayName(template).toLowerCase()
    const groups = templateGroupSearchNames(template.group).map((name) => name.toLowerCase())
    return zh.includes(normalized) || en.includes(normalized) || display.includes(normalized) || groups.some((name) => name.includes(normalized))
  })
}

/** 最近使用：去重、置顶、截断到 8 个。 */
export function pushRecentTemplate(list: string[], id: string): string[] {
  return [id, ...list.filter((item) => item !== id)].slice(0, RECENT_TEMPLATE_LIMIT)
}

/** 清理已被删除（或不再存在）的模板 id，避免"最近使用"里留下 stale 项。 */
export function pruneRecentTemplates(list: string[], available: ReadonlySet<string>): string[] {
  return list.filter((id) => available.has(id))
}
