import type { StoreServices } from '../../packages/core/src/platform/types'

import { normalizeLocale, type UiLocale } from '../../shared/i18n'
import { normalizeCommandLayout } from '../../shared/commandLayout'

interface StoredState {
  locale?: UiLocale
  recentFiles?: string[]
  recentTemplates?: string[]
  commandBarPinned?: unknown
  userPresets?: unknown[]
  panelPositions?: Record<string, unknown>
  gridEnabled?: boolean
  userTemplates?: unknown[]
}

export function createBrowserStore(storage: Storage = localStorage): StoreServices {
  const readRecord = (namespace: string): StoredState => {
    const raw = storage.getItem(`moldesign:store:${namespace}`)
    if (raw === null) return {}
    const value: unknown = JSON.parse(raw)
    if (value === null) return {} // Earlier stores used JSON null for uninitialized preferences.
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid stored preferences')
    return value as StoredState
  }
  const read = (namespace: string): StoredState => {
    try {
      return readRecord(namespace)
    } catch {
      return {}
    }
  }
  const write = (namespace: string, value: unknown): void => {
    storage.setItem(`moldesign:store:${namespace}`, JSON.stringify(value))
  }
  const preferences = () => read('preferences')
  const storedPreferences = () => {
    const value = readRecord('preferences')
    if (value.userPresets !== undefined && !Array.isArray(value.userPresets)) throw new Error('Invalid stored presets')
    return value
  }
  const recent = () => read('recent-files')
  const templates = () => read('templates')
  const active = normalizeLocale(preferences().locale)
  return {
    getLanguage: async () => ({ active, preferred: normalizeLocale(preferences().locale) }),
    setLanguage: async (locale) => write('preferences', { ...storedPreferences(), locale }),
    getStylePresets: async () => (storedPreferences().userPresets ?? []) as never,
    setStylePresets: async (presets) => { write('preferences', { ...storedPreferences(), userPresets: presets }) },
    getPanelPosition: async (panel) => (preferences().panelPositions?.[panel] ?? null) as never,
    setPanelPosition: async (panel, position) => {
      const current = storedPreferences()
      write('preferences', { ...current, panelPositions: { ...current.panelPositions, [panel]: position } })
    },
    getGridEnabled: async () => preferences().gridEnabled === true,
    setGridEnabled: async (enabled) => { write('preferences', { ...storedPreferences(), gridEnabled: enabled }) },
    getUserTemplates: async () => (templates().userTemplates ?? []) as never,
    saveUserTemplate: async (template) => {
      const current = (templates().userTemplates ?? []) as Array<Record<string, unknown>>
      if (current.length >= 100) throw new Error('最多保存 100 个自定义模板')
      const record = { ...template, id: crypto.randomUUID(), created: new Date().toISOString() }
      write('templates', { userTemplates: [...current, record] })
      return record as never
    },
    deleteUserTemplate: async (id) => { write('templates', { userTemplates: (templates().userTemplates ?? []).filter((item) => (item as { id: string }).id !== id) }) },
    getRecentFiles: async () => recent().recentFiles ?? [],
    clearRecentFiles: async () => { write('recent-files', { recentFiles: [] }) },
    getRecentTemplates: async () => preferences().recentTemplates ?? [],
    setRecentTemplates: async (ids) => {
      const cleaned = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))].slice(0, 8)
      write('preferences', { ...storedPreferences(), recentTemplates: cleaned })
    },
    getCommandLayout: async () => normalizeCommandLayout(preferences().commandBarPinned),
    setCommandLayout: async (ids) => { write('preferences', { ...storedPreferences(), commandBarPinned: normalizeCommandLayout(ids) }) },
  }
}
