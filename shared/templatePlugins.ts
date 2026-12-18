import type { UserTemplate } from './templates'

export interface TemplatePlugin {
  id: string
  name: string
  version: string
  publisher: string
  enabled: boolean
  templates: UserTemplate[]
}

export interface TemplatePluginServices {
  list(): Promise<TemplatePlugin[]>
  install(): Promise<TemplatePlugin[]>
  setEnabled(id: string, enabled: boolean): Promise<TemplatePlugin[]>
  remove(id: string): Promise<TemplatePlugin[]>
}
