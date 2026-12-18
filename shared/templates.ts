import builtinTemplateData from './templatesBuiltin.json'
import { functionalGroupTemplates } from './functionalGroups'

export interface UserTemplate {
  id: string
  name: string
  content: string
  created: string
}

export interface TemplateRecord extends UserTemplate {
  builtIn: boolean
  command?: string
  group?: string
}

export const builtInTemplates = [...builtinTemplateData, ...functionalGroupTemplates] as TemplateRecord[]
