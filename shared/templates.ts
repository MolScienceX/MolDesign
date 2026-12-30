import extendedTemplateData from './templatesExtended.json'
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

// Idealised, unit-bond drawings for the supplied V2000 atom order (y up).
// Only x/y change. Preserve bond order, attachment metadata and the user's document style.
const templateCoordinates: Record<string, [string, Array<[number, number]>]> = {
  // Orient the fused rings so neither bond enters the right-hand H of a ring NH.
  'official-208-guanine': ['NCCCNNCCNON', [
    [-1.1692, -1.6092], [-0.5, -0.8660], [-2.0827, -1.2025], [-1, 0],
    [0.5, -0.8660], [-1.9782, -0.2079], [-0.5, 0.8660], [1, 0],
    [0.5, 0.8660], [-1, 1.7321], [2, 0],
  ]],
  'official-104-12-crown-4': ['CCOCCOCCOCCO', [
    [1.8660, -0.5], [1.8660, 0.5], [1.3660, 1.3660], [0.5, 1.8660],
    [-0.5, 1.8660], [-1.3660, 1.3660], [-1.8660, 0.5], [-1.8660, -0.5],
    [-1.3660, -1.3660], [-0.5, -1.8660], [0.5, -1.8660], [1.3660, -1.3660],
  ]],
  'official-106-14-crown-4': ['CCCOOCCCCOOCCC', [
    [2.5, 0], [2, 0.8660], [2, -0.8660], [1, 0.8660], [1, -0.8660],
    [0.5, 1.7321], [0.5, -1.7321], [-0.5, 1.7321], [-0.5, -1.7321],
    [-1, 0.8660], [-1, -0.8660], [-2, 0.8660], [-2, -0.8660], [-2.5, 0],
  ]],
}

function layoutBuiltIn(template: TemplateRecord): TemplateRecord {
  const layout = templateCoordinates[template.id]
  if (!layout) return template
  const [atoms, points] = layout
  const lines = template.content.split('\n')
  if (Number(lines[3].slice(0, 3)) !== points.length ||
      lines.slice(4, 4 + points.length).map(line => line.slice(31, 34).trim()).join('') !== atoms) return template
  points.forEach(([x, y], i) => {
    lines[4 + i] = x.toFixed(4).padStart(10) + y.toFixed(4).padStart(10) + lines[4 + i].slice(20)
  })
  return { ...template, content: lines.join('\n') }
}

export const builtInTemplates = [...builtinTemplateData.map(layoutBuiltIn), ...functionalGroupTemplates, ...extendedTemplateData] as TemplateRecord[]
