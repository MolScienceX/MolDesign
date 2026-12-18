export interface PanelPosition {
  x: number
  y: number
}

export interface DocumentStyle {
  [key: string]: unknown
  bondLength?: number
  bondLengthUnit?: 'px' | 'cm' | 'pt' | 'inch'
  bondSpacing?: number
  bondThickness?: number
  bondThicknessUnit?: 'px' | 'cm' | 'pt' | 'inch'
  stereoBondWidth?: number
  stereoBondWidthUnit?: 'px' | 'cm' | 'pt' | 'inch'
  hashSpacing?: number
  hashSpacingUnit?: 'px' | 'cm' | 'pt' | 'inch'
  reactionComponentMarginSize?: number
  reactionComponentMarginSizeUnit?: 'px' | 'cm' | 'pt' | 'inch'
  imageResolution?: '72' | '600'
  preset?: 'acs-1996' | 'custom'
  aromaticCircle?: boolean
  carbonExplicitly?: boolean
  showCharge?: boolean
  chargeScale?: number
  radicalScale?: number
  lonePairScale?: number
  showValence?: boolean
  showStereoFlags?: boolean
  font?: string
  fontsz?: number
  fontszUnit?: 'px' | 'pt' | 'cm' | 'inch'
  fontszsub?: number
  fontszsubUnit?: 'px' | 'pt' | 'cm' | 'inch'
  rotationStep?: number
  showValenceWarnings?: boolean
  atomColoring?: boolean
}

export const isChargeScale = (value: unknown): value is number =>
  typeof value === 'number' && value >= 50 && value <= 200

export interface StylePreset {
  id: string
  name: string
  style: DocumentStyle
  builtIn?: boolean
}

export const DOCUMENT_STYLE_KEYS = [
  'bondLength', 'bondLengthUnit', 'bondSpacing', 'bondThickness', 'bondThicknessUnit',
  'stereoBondWidth', 'stereoBondWidthUnit', 'hashSpacing', 'hashSpacingUnit',
  'reactionComponentMarginSize', 'reactionComponentMarginSizeUnit', 'imageResolution',
  'aromaticCircle', 'carbonExplicitly', 'showCharge', 'chargeScale', 'radicalScale', 'lonePairScale', 'showValence', 'showStereoFlags',
  'font', 'fontsz', 'fontszUnit', 'fontszsub', 'fontszsubUnit',
  'rotationStep', 'showValenceWarnings', 'atomColoring', 'preset',
] as const

export type DocumentStyleKey = typeof DOCUMENT_STYLE_KEYS[number]

export function pickDocumentStyle(source: Readonly<Record<string, unknown>> | null | undefined): DocumentStyle {
  const style: Record<string, unknown> = {}
  if (!source) return style
  for (const key of DOCUMENT_STYLE_KEYS) {
    if (source[key] !== undefined) style[key] = source[key]
  }
  return style
}

// Keep the established rendering scale for documents with no stored bond length.
export const DEFAULT_DOCUMENT_BOND_LENGTH = { bondLength: 40, bondLengthUnit: 'px' } as const

// 旧稿兼容回退：图稿没有保存的样式字段按 2026-12 之前画布一直使用的取值显示。
export const LEGACY_DOCUMENT_STYLE = {
  ...DEFAULT_DOCUMENT_BOND_LENGTH,
  bondSpacing: 15,
  bondThickness: 2,
  bondThicknessUnit: 'px',
  stereoBondWidth: 6,
  stereoBondWidthUnit: 'px',
  hashSpacing: 1.2,
  hashSpacingUnit: 'px',
  reactionComponentMarginSize: 20,
  reactionComponentMarginSizeUnit: 'px',
  imageResolution: '72',
  aromaticCircle: true,
  carbonExplicitly: false,
  showCharge: true,
  chargeScale: 100,
  radicalScale: 100,
  lonePairScale: 100,
  showValence: true,
  showStereoFlags: false,
  font: '30px Arial',
  fontsz: 13,
  fontszUnit: 'px',
  fontszsub: 13,
  fontszsubUnit: 'px',
  rotationStep: 15,
  showValenceWarnings: true,
  atomColoring: true,
  preset: 'custom',
} as const satisfies Required<Pick<DocumentStyle, DocumentStyleKey>>

// ACS 绘图指南「Chemical Structures」的 ACS 1996 约定：键长 14.4 pt、线宽 0.6 pt、粗线宽 2.0 pt、
// 多重键间距 18%、虚楔间距 2.5 pt、边距宽 1.6 pt、Arial 10 pt。键名与单位同引擎的 ACS 预设。
export const ACS_1996_DOCUMENT_STYLE = {
  atomColoring: false,
  font: '30px Arial',
  fontsz: 10,
  fontszUnit: 'pt',
  fontszsub: 10,
  fontszsubUnit: 'pt',
  reactionComponentMarginSize: 1.6,
  reactionComponentMarginSizeUnit: 'pt',
  imageResolution: '600',
  bondLength: 14.4,
  bondLengthUnit: 'pt',
  bondSpacing: 18,
  bondThickness: 0.6,
  bondThicknessUnit: 'pt',
  stereoBondWidth: 2,
  stereoBondWidthUnit: 'pt',
  hashSpacing: 2.5,
  hashSpacingUnit: 'pt',
  preset: 'acs-1996',
} as const satisfies DocumentStyle

const CSS_PX_PER_UNIT: Record<string, number> = { px: 1, pt: 96 / 72, cm: 96 / 2.54, inch: 96 }

// ACS 1996 来源的图稿（文档样式带 preset: 'acs-1996'）里，键长、普通线宽、字号和上下标字号逐项判断：
// 仍等于 ACS 取值的那一项按标称像素值渲染（14.4 pt = 19.2 px、0.6 pt = 0.8 px、10 pt = 13.3333 px），
// 改过的项和没有标记的图稿不在这里给值，由引擎按整数像素换算（14.4 pt 得 19 px、30.5 pt 得 41 px、1.5 px 得 2 px）。
export function nominalRenderOptions(style: Readonly<Record<string, unknown>>): Record<string, number> {
  if (style.preset !== 'acs-1996') return {}
  const acs = ACS_1996_DOCUMENT_STYLE as Readonly<Record<string, unknown>>
  const unchanged = (...keys: string[]) => keys.every((key) => style[key] === acs[key])
  const px = (value: number, unit: string) => Number((value * CSS_PX_PER_UNIT[unit]).toFixed(4))
  const options: Record<string, number> = {}
  if (unchanged('bondLength', 'bondLengthUnit')) {
    options.microModeScale = px(ACS_1996_DOCUMENT_STYLE.bondLength, ACS_1996_DOCUMENT_STYLE.bondLengthUnit)
    if (typeof style.bondSpacing === 'number') {
      options.bondSpacingInPx = options.bondSpace = Number((options.microModeScale * style.bondSpacing / 100).toFixed(4))
    }
  }
  if (unchanged('bondThickness', 'bondThicknessUnit')) {
    options.bondThicknessInPx = options.lineWidth = px(ACS_1996_DOCUMENT_STYLE.bondThickness, ACS_1996_DOCUMENT_STYLE.bondThicknessUnit)
  }
  if (unchanged('fontsz', 'fontszUnit')) {
    options.fontszInPx = options.atomSelectionPlateRadius = px(ACS_1996_DOCUMENT_STYLE.fontsz, ACS_1996_DOCUMENT_STYLE.fontszUnit)
    options.fontRLabel = options.fontszInPx * 1.2
    options.fontRLogic = options.fontszInPx * 0.7
  }
  if (unchanged('fontszsub', 'fontszsubUnit')) {
    options.fontszsubInPx = options.subFontSize = px(ACS_1996_DOCUMENT_STYLE.fontszsub, ACS_1996_DOCUMENT_STYLE.fontszsubUnit)
  }
  return options
}

export function builtInDocumentStyle(): DocumentStyle {
  return { showStereoFlags: false, ...ACS_1996_DOCUMENT_STYLE }
}
