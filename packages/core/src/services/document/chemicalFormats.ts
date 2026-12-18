import { NATIVE_DOCUMENT_EXTENSION } from '../../../../../shared/branding'
import { message } from '../../../../../shared/i18n'
import type { DialogFilter } from '../../platform'

export type ChemicalExportFormat =
  | 'mol-v2000'
  | 'mol-v3000'
  | 'rxn'
  | 'smiles'
  | 'sdf'
  | 'cdxml'
  | 'cdx'

export type SaveDocumentFormat = 'mold' | ChemicalExportFormat | 'svg' | 'png'

export interface SaveFormatDefinition {
  value: SaveDocumentFormat
  label: string
  extension: string
  name: string
  binary?: boolean
}

export const DEFAULT_SAVE_FORMAT: SaveDocumentFormat = 'mold'

export const saveDocumentFormats: SaveFormatDefinition[] = [
  { value: 'mold', label: '分子设计文档（.mold）', extension: NATIVE_DOCUMENT_EXTENSION, name: '分子设计文档', binary: true },
  { value: 'mol-v3000', label: 'MOL V3000（.mol）', extension: 'mol', name: 'MOL V3000 文件' },
  { value: 'mol-v2000', label: 'MOL V2000（.mol）', extension: 'mol', name: 'MOL V2000 文件' },
  { value: 'rxn', label: 'RXN 反应（.rxn）', extension: 'rxn', name: 'RXN 反应文件' },
  { value: 'sdf', label: 'SDF（.sdf）', extension: 'sdf', name: 'SDF 文件' },
  { value: 'smiles', label: 'SMILES（.smi）', extension: 'smi', name: 'SMILES 文件' },
  { value: 'cdxml', label: 'ChemDraw XML（.cdxml）', extension: 'cdxml', name: 'ChemDraw XML 文件' },
  { value: 'cdx', label: 'ChemDraw 二进制（.cdx）', extension: 'cdx', name: 'ChemDraw 二进制文件', binary: true },
  { value: 'svg', label: 'SVG 矢量图（.svg）', extension: 'svg', name: 'SVG 矢量图' },
  { value: 'png', label: 'PNG 图片（.png）', extension: 'png', name: 'PNG 图片', binary: true },
]

const OPEN_FILTER_KEYS = ['all', 'mol', 'kdx', 'int', 'other', 'compat', 'allFiles'] as const

export const openDocumentFilters: DialogFilter[] = [
  {
    name: '所有支持的分子格式',
    extensions: ['mol', 'kdx', 'int', 'rxn', 'sdf', 'smi', 'cdxml', 'cdx', 'ket', NATIVE_DOCUMENT_EXTENSION],
  },
  { name: 'MOL 分子文件', extensions: ['mol'] },
  { name: 'KingDraw 文档（基础结构读取）', extensions: ['kdx'] },
  { name: 'InDraw 文档（基础结构读取）', extensions: ['int'] },
  { name: '其他化学格式', extensions: ['rxn', 'sdf', 'smi', 'cdxml', 'cdx', 'ket'] },
  { name: '分子设计兼容文档', extensions: [NATIVE_DOCUMENT_EXTENSION] },
  { name: '所有文件', extensions: ['*'] },
]

export function writableFormatForPath(filePath: string, content: string): SaveDocumentFormat | null {
  const extension = filePath.split('.').pop()?.toLowerCase()
  switch (extension) {
    case 'mol': {
      // V2000/V3000 共用 .mol：以第 4 行 counts 行为准，并容忍 CR-only 换行与文件头空行。
      const lines = content.split(/\r\n|\r|\n/)
      const countsLine = lines[3] ?? ''
      if (/\bV3000\b/.test(countsLine)) return 'mol-v3000'
      if (/\bV2000\b/.test(countsLine)) return 'mol-v2000'
      // 回退只扫描第 2–10 行：标题行（第 1 行）里出现 V3000 字样不得改变保存版本。
      const fallback = lines.slice(1, 10).find((line) => /\bV(2000|3000)\b/.test(line)) ?? ''
      return /\bV3000\b/.test(fallback) ? 'mol-v3000' : 'mol-v2000'
    }
    case 'rxn':
    case 'sdf':
    case 'cdxml':
    case 'cdx':
    case 'mold':
      return extension
    case 'smi':
      return 'smiles'
    default:
      return null
  }
}

export function localizedOpenDocumentFilters(): DialogFilter[] {
  return openDocumentFilters.map((filter, index) => ({
    ...filter,
    name: message(`open.filter.${OPEN_FILTER_KEYS[index]}`, filter.name),
  }))
}

/** 保存对话框里的格式名；英文会话使用本地化文案，中文回退保持原字符串。 */
export function saveFormatLabel(format: SaveDocumentFormat): string {
  const definition = saveDocumentFormats.find((candidate) => candidate.value === format)
  if (!definition) throw new Error('未知保存格式')
  return message(`format.${format}.label`, definition.label)
}

export function saveFormatName(format: SaveDocumentFormat): string {
  const definition = saveDocumentFormats.find((candidate) => candidate.value === format)
  if (!definition) throw new Error('未知保存格式')
  return message(`format.${format}.name`, definition.name)
}

export function fileNameForFormat(documentName: string, format: SaveDocumentFormat, untitled = '未命名'): string {
  const definition = saveDocumentFormats.find((candidate) => candidate.value === format)
  if (!definition) throw new Error('未知保存格式')
  return `${documentName.replace(/\.[^.]+$/, '') || untitled}.${definition.extension}`
}

export function ensureFormatExtension(filePath: string, format: SaveDocumentFormat): string {
  const definition = saveDocumentFormats.find((candidate) => candidate.value === format)
  if (!definition) throw new Error('未知保存格式')
  return filePath.toLowerCase().endsWith(`.${definition.extension}`)
    ? filePath
    : `${filePath}.${definition.extension}`
}
