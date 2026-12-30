import type { TrialSource } from '../../plugin-sdk/src'
import type { NmrPrediction } from '../src/types'
import { TIER_COLORS } from '../src/types'
import { generateSpectrum } from '../src/spectrum'
import { libraryMonth, message } from './language'
/** 核种显示名：1H→¹H、13C→¹³C；未知核种原样返回。 */
export function nucleusLabel(nucleus: string): string {
  if (nucleus === '1H') return '¹H'
  if (nucleus === '13C') return '¹³C'
  return nucleus
}

export const NMR_SVG_WIDTH = 900
export const STRUCTURE_HEIGHT = 240
export const SPECTRUM_HEIGHT = 400
const GAP = 16
const PAD = 20
const PLOT_HEIGHT = 150
const BASELINE = 300

function tiers() { return [message('nmr.tierHigh', '高可信'), message('nmr.tierMid', '中可信'), message('nmr.tierLow', '低可信')] }

/** 根 `<style>`：独立打开时必须自带这些规则，不能依赖 app-shell.css。 */
const INLINE_STYLE = `
  .nmr-axis { fill: none; stroke: #727b86; stroke-width: 1; }
  .nmr-spectrum-line { fill: none; stroke: #263746; stroke-width: 1; }
  .nmr-peak { opacity: .75; stroke-width: 1.5; }
  .nmr-text { fill: #727b86; font-size: 11px; font-family: Arial, Helvetica, sans-serif; }
  .nmr-title { fill: #1f2733; font-size: 17px; font-weight: 700; font-family: Arial, Helvetica, sans-serif; }
  .nmr-footer { fill: #7a8494; font-size: 10.5px; font-family: Arial, Helvetica, sans-serif; }
`

/** 谱图子 SVG：显式 x/y/width/height/viewBox，类名与屏幕上一致，但不含 hover/active 状态。 */
export function buildSpectrumSvg(prediction: Omit<NmrPrediction, 'displayMolfile'>, x: number, y: number): string {
  const spectrum = generateSpectrum(prediction.signals, { lineWidthHz: prediction.nucleus === '1H' ? 1 : 2.5 })
  const x0 = spectrum.x[0]
  const xn = spectrum.x[spectrum.x.length - 1]
  const width = NMR_SVG_WIDTH - PAD * 2
  const left = 50
  const right = 30
  const plotWidth = width - left - right
  const xFor = (ppm: number) => left + ((x0 - ppm) / (x0 - xn)) * plotWidth
  const points = spectrum.x
    .map((px, index) => `${xFor(px).toFixed(2)},${(BASELINE - spectrum.y[index] * PLOT_HEIGHT).toFixed(2)}`)
    .join(' ')

  const ticks = Array.from({ length: 7 }, (_, index) => x0 - ((x0 - xn) * index) / 6)
  const tickMarkup = ticks.map((ppm) => {
    const tx = xFor(ppm).toFixed(1)
    return `<line class="nmr-axis" x1="${tx}" y1="${BASELINE}" x2="${tx}" y2="${BASELINE + 6}"/>` +
      `<text class="nmr-text" x="${tx}" y="${BASELINE + 22}" text-anchor="middle">${ppm.toFixed(1)}</text>`
  }).join('')

  const peaks = prediction.signals.filter((signal) => signal.delta !== null).map((signal) => {
    const delta = signal.delta as number
    const px = Math.max(left + 4, Math.min(xFor(delta), width - right - 40))
    const top = BASELINE - Math.max(25, signal.integral / Math.max(...prediction.signals.map((item) => item.integral)) * PLOT_HEIGHT)
    const color = TIER_COLORS[signal.tier]
    return `<line class="nmr-peak" data-nmr-peak="${signal.id}" x1="${px.toFixed(1)}" y1="${BASELINE}" x2="${px.toFixed(1)}" y2="${top.toFixed(1)}" stroke="${color}"/>` +
      `<text x="${px.toFixed(1)}" y="${(top - 6).toFixed(1)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="12" font-weight="600" fill="${color}">${delta.toFixed(prediction.nucleus === '1H' ? 2 : 1)}</text>`
  }).join('')

  return [
    `<svg x="${x}" y="${y}" width="${width}" height="${SPECTRUM_HEIGHT}" viewBox="0 0 ${width} ${SPECTRUM_HEIGHT}">`,
    `<line class="nmr-axis" x1="${left}" y1="${BASELINE}" x2="${width - right}" y2="${BASELINE}"/>`,
    `<polyline class="nmr-spectrum-line" points="${points}"/>`,
    tickMarkup,
    peaks,
    `<text class="nmr-text" x="${width - right}" y="${BASELINE + 22}" text-anchor="end">δ / ppm</text>`,
    '</svg>',
  ].join('')
}

/**
 * 组合导出 SVG：结构在上、谱图在下。两个子图都有显式几何，
 * 结构 SVG 由调用方从当前窗口克隆并去掉 hover/active 后传入。
 * 谱图 y 只在此处计算一次，并同时传给 buildSpectrumSvg 与外层布局，避免双重偏移。
 */
export function composeNmrSvg(prediction: Omit<NmrPrediction, 'displayMolfile'>, source: TrialSource, structureSvg?: string | null): string {
  const width = NMR_SVG_WIDTH
  const structureY = PAD + 26
  const spectrumY = structureY + STRUCTURE_HEIGHT + GAP
  const height = spectrumY + SPECTRUM_HEIGHT + 70
  const spectrum = buildSpectrumSvg(prediction, PAD, spectrumY)
  const structure = structureSvg
    ? structureSvg.replace(/<svg([^>]*)>/, `<svg$1 x="${PAD}" y="${structureY}" width="${width - PAD * 2}" height="${STRUCTURE_HEIGHT}">`)
    : `<text class="nmr-text" x="${width / 2}" y="${structureY + STRUCTURE_HEIGHT / 2}" text-anchor="middle">结构预览不可用</text>`

  const footer = 'Data: NMRShiftDB ' + libraryMonth(source.library.version) + ' · nmrshiftdb2 Database License'
  const legend = tiers().map((name, index) =>
    `<circle cx="${PAD + index * 110}" cy="${height - 46}" r="5" fill="${TIER_COLORS[(index + 1) as 1 | 2 | 3]}"/>` +
    `<text class="nmr-text" x="${PAD + index * 110 + 10}" y="${height - 42}">${name}</text>`,
  ).join('')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<metadata>${JSON.stringify(source).replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</metadata>`,
    `<style>${INLINE_STYLE}</style>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text class="nmr-title" x="${PAD}" y="${PAD + 18}">${nucleusLabel(prediction.nucleus)} NMR ${message('nmr.resultTitleSuffix', '预测')} · MolDesign</text>`,
    structure,
    spectrum,
    legend,
    `<text class="nmr-footer" x="${PAD}" y="${height - 16}">${footer}</text>`,
    '</svg>',
  ].join('\n')
}

/** 峰表：制表符分隔；delta 缺失输出 —，stat 缺失样本数记 0，活泼氢附提示。 */
export function formatPeakTable(prediction: Omit<NmrPrediction, 'displayMolfile'>): string {
  const header = [
    message('nmr.table.index', '序号'),
    message('nmr.table.delta', 'δ (ppm)'),
    message('nmr.table.confidence', '可信度'),
    message('nmr.table.sphere', '匹配层'),
    message('nmr.table.samples', '样本数'),
    message('nmr.table.notes', '备注'),
  ].join('\t')
  const rows = prediction.signals.map((signal, index) => {
    const tier = signal.tier === 1
      ? message('nmr.table.high', '高')
      : signal.tier === 2 ? message('nmr.table.mid', '中') : message('nmr.table.low', '低')
    return [
      index + 1,
      signal.delta === null ? '—' : signal.delta.toFixed(prediction.nucleus === '1H' ? 2 : 1),
      tier,
      signal.sphere,
      signal.stat?.ncs ?? 0,
      signal.labile ? message('nmr.labileNote', '活泼氢，仅供参考') : '',
    ].join('\t')
  })
  return [header, ...rows].join('\n')
}

/**
 * B7-09B：把屏幕上已渲染的结构 SVG 克隆成可独立打开的导出件。
 * 工作区内窗口与独立只读结果窗共用这一份清理逻辑：复制计算样式、
 * 去掉 hover/active 固化值，再由调用方组合谱图。
 */
export function captureNmrStructureSvg(host: HTMLElement | null): string | null {
  const svg = host?.querySelector('svg')
  if (!svg) return null
  const clone = svg.cloneNode(true) as SVGSVGElement
  const originals = [...svg.querySelectorAll('*')]
  const clones = [...clone.querySelectorAll('*')]
  clones.forEach((element, elementIndex) => {
    const source = originals[elementIndex]
    if (!source) return
    const style = window.getComputedStyle(source)
    for (const property of ['fill', 'stroke', 'stroke-width', 'font-size', 'font-family', 'font-weight', 'text-anchor'] as const) {
      const value = style.getPropertyValue(property)
      if (value) element.setAttribute(property, value)
    }
    element.removeAttribute('data-highlighted-signal')
  })
  // 不能只删 class：hover 时 stroke-width/font-weight 已被复制成显式属性，必须显式复位。
  clone.querySelectorAll('.nmr-atom-hit').forEach((element) => element.setAttribute('stroke-width', '0'))
  clone.querySelectorAll('.nmr-shift-label').forEach((element) => element.setAttribute('font-weight', '600'))
  clones.forEach((element) => element.removeAttribute('class'))
  const viewBox = svg.viewBox.baseVal
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    clone.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`)
  }
  clone.removeAttribute('width')
  clone.removeAttribute('height')
  clone.removeAttribute('style')
  return clone.outerHTML
}
