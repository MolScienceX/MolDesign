import path from 'node:path'
import type { DocumentStyle, PanelPosition, StylePreset } from '../../../../shared/preferences'
import type { UserTemplate } from '../../../../shared/templates'
import { normalizeLocale, sessionLocale, setSessionLocale, supportedLocales, type UiLocale } from '../../../../shared/i18n'
import { MAX_DOCUMENT_BYTES } from '../documentManager'
import { normalizeCommandLayout } from '../../../../shared/commandLayout'
import { readInstallerLanguage, resolveInitialLanguage } from '../installerLanguage'
import { assertString, handle } from './handle'

export async function registerPreferenceHandlers(): Promise<void> {
  const { default: Store } = await import('electron-store')
  const preferenceStore = new Store<{ locale?: UiLocale; userPresets: StylePreset[]; panelPositions: Record<string, PanelPosition>; gridEnabled: boolean; recentTemplates: string[]; commandBarPinned?: string[] }>({
    name: 'moldesign-preferences',
    defaults: { userPresets: [], panelPositions: {}, gridEnabled: false, recentTemplates: [] },
  })
  const templateStore = new Store<{ userTemplates: UserTemplate[] }>({
    name: 'moldesign-templates',
    defaults: { userTemplates: [] },
  })

  // 语言必须在菜单和窗口创建前确定：已有有效偏好优先，其次安装器语言，最后简中。
  // 只有「无有效偏好、本次取自安装器」时才把 locale 写进当前用户偏好，后续升级/移走标记仍保留；
  // 不写其他键、不覆盖已有有效偏好，也不写其他用户。
  const storedPreference = preferenceStore.get('locale')
  const installerLanguage = readInstallerLanguage(
    typeof process.resourcesPath === 'string' ? path.join(process.resourcesPath, 'installer-language.txt') : null,
  )
  const initialLanguage = resolveInitialLanguage(storedPreference, installerLanguage)
  if (initialLanguage.source === 'installer') preferenceStore.set('locale', initialLanguage.locale)
  setSessionLocale(initialLanguage.locale)
  handle('preferences:get-language', () => {
    const stored = preferenceStore.get('locale')
    const preferred = supportedLocales.find((locale) => locale === stored) ?? initialLanguage.locale
    return { active: sessionLocale(), preferred }
  })
  handle('preferences:set-language', (_event, value: unknown) => {
    if (!supportedLocales.some((locale) => locale === value)) throw new TypeError('不支持的界面语言')
    preferenceStore.set('locale', normalizeLocale(value))
  })

  handle('preferences:get-presets', () => preferenceStore.get('userPresets'))

  handle('preferences:get-recent-templates', () => {
    const stored: unknown = preferenceStore.get('recentTemplates')
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string').slice(0, 8) : []
  })

  handle('preferences:set-recent-templates', (_event, value: unknown) => {
    if (!Array.isArray(value)) throw new TypeError('最近使用模板必须是字符串数组')
    if (value.length > 8) throw new RangeError('最近使用模板最多 8 个')
    const ids: string[] = []
    for (const candidate of value) {
      if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 120) {
        throw new TypeError('最近使用模板格式无效')
      }
      if (!ids.includes(candidate)) ids.push(candidate)
    }
    preferenceStore.set('recentTemplates', ids)
  })

  handle('preferences:get-command-layout', () => normalizeCommandLayout(preferenceStore.get('commandBarPinned')))
  handle('preferences:set-command-layout', (_event, value: unknown) => {
    if (!Array.isArray(value)) throw new TypeError('命令栏布局必须是字符串数组')
    preferenceStore.set('commandBarPinned', normalizeCommandLayout(value))
  })

  handle('preferences:set-presets', (_event, value: unknown) => {
    if (!Array.isArray(value) || value.length > 50) {
      throw new TypeError('样式预设必须是最多 50 项的数组')
    }
    const presets = value.map((candidate) => {
      if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
        throw new TypeError('样式预设格式无效')
      }
      const preset = candidate as Record<string, unknown>
      assertString(preset.id, '预设标识')
      assertString(preset.name, '预设名称')
      if (preset.id.length > 80 || preset.name.length > 80 ||
          typeof preset.style !== 'object' || preset.style === null || Array.isArray(preset.style)) {
        throw new TypeError('样式预设格式无效')
      }
      return { id: preset.id, name: preset.name, style: preset.style as DocumentStyle }
    })
    preferenceStore.set('userPresets', presets)
  })

  handle('panels:get-position', (_event, panel: unknown) => {
    if (panel !== 'period' && panel !== 'extended') throw new TypeError('面板标识无效')
    return preferenceStore.get('panelPositions')[panel] ?? null
  })

  handle('panels:set-position', (_event, panel: unknown, value: unknown) => {
    if (panel !== 'period' && panel !== 'extended') throw new TypeError('面板标识无效')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('面板位置无效')
    const position = value as Record<string, unknown>
    if (typeof position.x !== 'number' || !Number.isFinite(position.x) ||
        typeof position.y !== 'number' || !Number.isFinite(position.y)) throw new TypeError('面板位置无效')
    const positions = preferenceStore.get('panelPositions')
    preferenceStore.set('panelPositions', { ...positions, [panel]: { x: position.x, y: position.y } })
  })

  handle('grid:get', () => preferenceStore.get('gridEnabled'))

  handle('grid:set', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new TypeError('网格状态必须是布尔值')
    preferenceStore.set('gridEnabled', enabled)
  })

  handle('templates:get', () => templateStore.get('userTemplates'))

  handle('templates:save', (_event, value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new TypeError('模板参数必须是对象')
    }
    const candidate = value as Record<string, unknown>
    assertString(candidate.name, '模板名称')
    assertString(candidate.content, '模板内容')
    const name = candidate.name.trim()
    if (!name || name.length > 80 || !candidate.content || candidate.content.length > MAX_DOCUMENT_BYTES) {
      throw new TypeError('模板名称或内容无效')
    }
    const templates = templateStore.get('userTemplates')
    if (templates.length >= 100) throw new Error('最多保存 100 个自定义模板')
    const template: UserTemplate = {
      id: crypto.randomUUID(),
      name,
      content: candidate.content,
      created: new Date().toISOString(),
    }
    templateStore.set('userTemplates', [...templates, template])
    return template
  })

  handle('templates:delete', (_event, value: unknown) => {
    assertString(value, '模板标识')
    templateStore.set('userTemplates', templateStore.get('userTemplates').filter((template) => template.id !== value))
  })
}
