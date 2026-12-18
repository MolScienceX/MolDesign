import { getPlatform, getDocumentFiles } from '../../platform'
import { message } from '../../../../../shared/i18n'
import type { DocumentReference } from '../../platform/documents'
import { generateSpectrum, TIER_COLORS, type NmrPrediction } from './src'
import { nucleusLabel } from './nucleusLabel'
import { canvasSvgToPng } from '../export/exportService'

export const NMR_SVG_WIDTH = 900
export const STRUCTURE_HEIGHT = 240
export const SPECTRUM_HEIGHT = 400
const GAP = 16
const PAD = 20
const PLOT_HEIGHT = 150
const BASELINE = 300

const TIER_NAMES = ['高可信', '中可信', '低可信']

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
export function buildSpectrumSvg(prediction: NmrPrediction, x: number, y: number): string {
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
export function composeNmrSvg(prediction: NmrPrediction, structureSvg?: string | null): string {
  const width = NMR_SVG_WIDTH
  const structureY = PAD + 26
  const spectrumY = structureY + STRUCTURE_HEIGHT + GAP
  const height = spectrumY + SPECTRUM_HEIGHT + 70
  const spectrum = buildSpectrumSvg(prediction, PAD, spectrumY)
  const structure = structureSvg
    ? structureSvg.replace(/<svg([^>]*)>/, `<svg$1 x="${PAD}" y="${structureY}" width="${width - PAD * 2}" height="${STRUCTURE_HEIGHT}">`)
    : `<text class="nmr-text" x="${width / 2}" y="${structureY + STRUCTURE_HEIGHT / 2}" text-anchor="middle">结构预览不可用</text>`

  const footer = 'Data: NMRShiftDB 2026-03 · nmrshiftdb2 Database License'
  const legend = TIER_NAMES.map((name, index) =>
    `<circle cx="${PAD + index * 110}" cy="${height - 46}" r="5" fill="${TIER_COLORS[(index + 1) as 1 | 2 | 3]}"/>` +
    `<text class="nmr-text" x="${PAD + index * 110 + 10}" y="${height - 42}">${name}</text>`,
  ).join('')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<style>${INLINE_STYLE}</style>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text class="nmr-title" x="${PAD}" y="${PAD + 18}">${nucleusLabel(prediction.nucleus)} NMR 预测 · MolDesign</text>`,
    structureSvg ? structure : structure,
    spectrum,
    legend,
    `<text class="nmr-footer" x="${PAD}" y="${height - 16}">${footer}</text>`,
    '</svg>',
  ].join('\n')
}

/** 峰表：制表符分隔；delta 缺失输出 —，stat 缺失样本数记 0，活泼氢附提示。 */
export function formatPeakTable(prediction: NmrPrediction): string {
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

/** 兼容旧命名。 */
export const peakTableText = formatPeakTable

/** 导出文件名主干，供工作区内窗口与独立只读结果窗共用。 */
export function nmrExportBaseName(prediction: NmrPrediction): string {
  return `${prediction.nucleus === '1H' ? '1H' : '13C'}-NMR`
}

/** 组合 PNG 的 Base64 内容；写入目标由调用方决定（平台保存框或结果窗 IPC）。 */
export async function composeNmrPngBase64(prediction: NmrPrediction, structureSvg?: string | null, scale = 2): Promise<string> {
  const png = await canvasSvgToPng(composeNmrSvg(prediction, structureSvg), scale)
  const bytes = new Uint8Array(await png.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

async function exportPath(prediction: NmrPrediction, extension: 'svg' | 'png'): Promise<DocumentReference | null> {
  const selection = await getDocumentFiles().chooseTarget(`${nmrExportBaseName(prediction)}.${extension}`, [
    { name: extension === 'svg' ? 'SVG 矢量图' : 'PNG 图片', extensions: [extension] },
  ], 'as-selected')
  return selection?.ref ?? null
}

export async function exportNmrSvg(prediction: NmrPrediction, structureSvg?: string | null): Promise<boolean> {
  const target = await exportPath(prediction, 'svg')
  if (!target) return false
  await getDocumentFiles().write(target, { content: composeNmrSvg(prediction, structureSvg) })
  return true
}

export async function exportNmrPng(prediction: NmrPrediction, structureSvg?: string | null, scale = 2): Promise<boolean> {
  const target = await exportPath(prediction, 'png')
  if (!target) return false
  await getDocumentFiles().write(target, { content: await composeNmrPngBase64(prediction, structureSvg, scale), encoding: 'base64' })
  return true
}

export async function copyPeakTable(prediction: NmrPrediction): Promise<void> {
  await getPlatform().clipboard.writeTextClipboard(formatPeakTable(prediction))
}
