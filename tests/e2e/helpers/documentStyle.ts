import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { chromium, type Browser } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'
import { waitForTabEditor } from '../helpers'

/**
 * AC-020 第 4 项的 ACS 1996 绘图约定（ACS 绘图指南「Chemical Structures」）：
 * 固定键长 14.4 pt、普通线宽 0.6 pt、粗线宽 2.0 pt、多重键间距为键长的 18%、
 * 虚楔短线间距 2.5 pt、边距宽 1.6 pt，Windows 文字 Arial 10 pt。
 * 这里独立于产品常量写一份，用来核对产品取值。
 */
export const ACS_1996 = {
  bondLength: 14.4,
  bondLengthUnit: 'pt',
  bondSpacing: 18,
  bondThickness: 0.6,
  bondThicknessUnit: 'pt',
  stereoBondWidth: 2,
  stereoBondWidthUnit: 'pt',
  hashSpacing: 2.5,
  hashSpacingUnit: 'pt',
  reactionComponentMarginSize: 1.6,
  reactionComponentMarginSizeUnit: 'pt',
  font: '30px Arial',
  fontsz: 10,
  fontszUnit: 'pt',
  fontszsub: 10,
  fontszsubUnit: 'pt',
} as const

/** 旧稿缺样式字段时的兼容回退：40 px 键长加上 2026-12 之前画布一直使用的引擎默认值。 */
export const LEGACY_FALLBACK = {
  bondLength: 40,
  bondLengthUnit: 'px',
  bondSpacing: 15,
  bondThickness: 2,
  bondThicknessUnit: 'px',
  stereoBondWidth: 6,
  stereoBondWidthUnit: 'px',
  hashSpacing: 1.2,
  hashSpacingUnit: 'px',
  font: '30px Arial',
  fontsz: 13,
  fontszUnit: 'px',
  fontszsub: 13,
  fontszsubUnit: 'px',
} as const

const COS30 = Math.sqrt(3) / 2

/**
 * 验证结构：120° 锯齿链，模型键长均为 1。
 * 键 0 C–C 单键、键 1 C=C 双键、键 2 与键 3 为相邻单键（链角）、键 4/5 链中杂原子 O、
 * 键 6 楔键接标签 NH2（含下标）、键 7 虚楔键接标签 OH。
 */
export const VERIFICATION_KET = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }] },
  mol0: {
    type: 'molecule',
    atoms: [
      { label: 'C', location: [0, 0, 0] },
      { label: 'C', location: [COS30, 0.5, 0] },
      { label: 'C', location: [2 * COS30, 0, 0] },
      { label: 'C', location: [3 * COS30, 0.5, 0] },
      { label: 'C', location: [4 * COS30, 0, 0] },
      { label: 'O', location: [5 * COS30, 0.5, 0] },
      { label: 'C', location: [6 * COS30, 0, 0] },
      { label: 'N', location: [3 * COS30, 1.5, 0] },
      { label: 'O', location: [4 * COS30, -1, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 2, atoms: [1, 2] },
      { type: 1, atoms: [2, 3] },
      { type: 1, atoms: [3, 4] },
      { type: 1, atoms: [4, 5] },
      { type: 1, atoms: [5, 6] },
      { type: 1, atoms: [3, 7], stereo: 1 },
      { type: 1, atoms: [4, 8], stereo: 6 },
    ],
  },
})

export const VERIFICATION_ATOMS = 9
export const VERIFICATION_BONDS = 8

const STYLE_OPTION_KEYS = [
  'bondLength', 'bondLengthUnit', 'bondSpacing', 'bondThickness', 'bondThicknessUnit',
  'stereoBondWidth', 'stereoBondWidthUnit', 'hashSpacing', 'hashSpacingUnit',
  'reactionComponentMarginSize', 'reactionComponentMarginSizeUnit', 'imageResolution',
  'font', 'fontsz', 'fontszUnit', 'fontszsub', 'fontszsubUnit',
  'atomColoring', 'aromaticCircle', 'carbonExplicitly', 'showCharge', 'showValence',
  'showStereoFlags', 'showValenceWarnings', 'rotationStep',
] as const

const DERIVED_OPTION_KEYS = [
  'microModeScale', 'bondThicknessInPx', 'bondSpacingInPx', 'stereoBondWidthInPx', 'hashSpacingInPx',
  'fontszInPx', 'fontszsubInPx', 'lineWidth', 'bondSpace', 'stereoBond', 'subFontSize', 'zoom',
] as const

export type StyleOptionKey = typeof STYLE_OPTION_KEYS[number]

export interface EngineOptions {
  /** 用户可设的样式选项（引擎当前值）。 */
  style: Partial<Record<StyleOptionKey, unknown>>
  /** 引擎换算后的像素值与派生值。 */
  derived: Record<string, unknown>
  /** lineattr 的 stroke-width，即画布实际使用的线宽。 */
  strokeWidth: unknown
  /** 画布缩放（editor.zoom()）。 */
  zoom: number
}

export async function engineOptions(page: Page): Promise<EngineOptions> {
  return page.evaluate(({ styleKeys, derivedKeys }) => {
    const options = window.ketcher!.editor.options() as unknown as Record<string, unknown>
    const pick = (keys: readonly string[]) => Object.fromEntries(keys.filter((key) => options[key] !== undefined).map((key) => [key, options[key]]))
    return {
      style: pick(styleKeys),
      derived: pick(derivedKeys),
      strokeWidth: (options.lineattr as Record<string, unknown> | undefined)?.['stroke-width'],
      zoom: window.ketcher!.editor.zoom(),
    }
  }, { styleKeys: STYLE_OPTION_KEYS, derivedKeys: DERIVED_OPTION_KEYS })
}

export interface RawPath {
  bondId: string | null
  bondType: string | null
  stereo: string | null
  from: string | null
  to: string | null
  d: string
  /** 子路径的顶点，已换算到根 SVG 的用户单位。 */
  subpaths: number[][][]
  unsupported: boolean
  strokeWidth: number
  strokeWidthAttr: string | null
}

export interface RawText {
  text: string
  /** 文字对象的编号（data-text-id）；原子标签等结构文字为 null。 */
  textId: string | null
  fontSize: number
  fontSizeAttr: string | null
  fontFamily: string
  fontWeight: string
  fontStyle: string
  box: { x: number; y: number; width: number; height: number }
}

export interface RawSvg {
  viewBox: { x: number; y: number; width: number; height: number } | null
  widthAttr: string | null
  heightAttr: string | null
  client: { width: number; height: number }
  /** 根 SVG 用户单位到屏幕 CSS px 的倍率（含 viewBox 与缩放）。 */
  screenScale: { x: number; y: number }
  arialAvailable: boolean
  paths: RawPath[]
  texts: RawText[]
}

/** 在页面内采集一个 SVG 根节点的键路径与文字。函数整体被序列化到浏览器执行，不能引用外部变量。 */
function collectSvg(root: SVGSVGElement): RawSvg {
  const rootMatrix = root.getCTM()
  const rootInverse = rootMatrix ? rootMatrix.inverse() : null
  const toRoot = (element: SVGGraphicsElement) => {
    const matrix = element.getCTM()
    return rootInverse && matrix ? rootInverse.multiply(matrix) : new DOMMatrix()
  }
  const parse = (d: string): { subpaths: number[][][]; unsupported: boolean } => {
    const subpaths: number[][][] = []
    let unsupported = false
    let current: number[][] | null = null
    let x = 0
    let y = 0
    for (const match of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
      const command = match[1]
      const values = (match[2].match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
      const relative = command === command.toLowerCase()
      switch (command.toUpperCase()) {
        case 'M':
        case 'L':
          for (let index = 0; index + 1 < values.length; index += 2) {
            x = relative ? x + values[index] : values[index]
            y = relative ? y + values[index + 1] : values[index + 1]
            if (command.toUpperCase() === 'M' && index === 0) {
              current = []
              subpaths.push(current)
            }
            current?.push([x, y])
          }
          break
        case 'H':
          for (const value of values) { x = relative ? x + value : value; current?.push([x, y]) }
          break
        case 'V':
          for (const value of values) { y = relative ? y + value : value; current?.push([x, y]) }
          break
        case 'Z':
          break
        default:
          unsupported = true
      }
    }
    return { subpaths, unsupported }
  }
  const paths = [...root.querySelectorAll<SVGPathElement>('path[data-bondid]')].map((element) => {
    const d = element.getAttribute('d') ?? ''
    const matrix = toRoot(element)
    const parsed = parse(d)
    return {
      bondId: element.getAttribute('data-bondid'),
      bondType: element.getAttribute('data-bondtype'),
      stereo: element.getAttribute('data-bondstereo'),
      from: element.getAttribute('data-fromatomid'),
      to: element.getAttribute('data-toatomid'),
      d,
      subpaths: parsed.subpaths.map((points) => points.map(([px, py]) => {
        const point = new DOMPoint(px, py).matrixTransform(matrix)
        return [point.x, point.y]
      })),
      unsupported: parsed.unsupported,
      strokeWidth: Number.parseFloat(getComputedStyle(element).strokeWidth),
      strokeWidthAttr: element.getAttribute('stroke-width'),
    }
  })
  const texts = [...root.querySelectorAll<SVGTextElement>('text')]
    .filter((element) => (element.textContent ?? '').trim().length > 0)
    .map((element) => {
      const style = getComputedStyle(element)
      const box = element.getBBox()
      const matrix = toRoot(element)
      const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]]
        .map(([px, py]) => new DOMPoint(px, py).matrixTransform(matrix))
      const xs = corners.map((point) => point.x)
      const ys = corners.map((point) => point.y)
      return {
        text: (element.textContent ?? '').trim(),
        textId: element.getAttribute('data-text-id'),
        fontSize: Number.parseFloat(style.fontSize),
        fontSizeAttr: element.getAttribute('font-size'),
        fontFamily: style.fontFamily,
        fontWeight: style.fontWeight,
        fontStyle: style.fontStyle,
        box: { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) },
      }
    })
  const screen = root.getScreenCTM()
  const viewBox = root.hasAttribute('viewBox') ? root.viewBox.baseVal : null
  const rect = root.getBoundingClientRect()
  return {
    viewBox: viewBox ? { x: viewBox.x, y: viewBox.y, width: viewBox.width, height: viewBox.height } : null,
    widthAttr: root.getAttribute('width'),
    heightAttr: root.getAttribute('height'),
    client: { width: rect.width, height: rect.height },
    screenScale: screen ? { x: Math.hypot(screen.a, screen.b), y: Math.hypot(screen.c, screen.d) } : { x: Number.NaN, y: Number.NaN },
    arialAvailable: document.fonts.check('13px Arial'),
    paths,
    texts,
  }
}

export function canvasSvg(page: Page): Locator {
  return page.locator('.editor-tab-content.active [data-testid="ketcher-canvas"] [class*="intermediateCanvas"] > svg')
}

export function previewSvg(page: Page): Locator {
  return page.getByTestId('style-preview-canvas').locator('svg').first()
}

export async function measureCanvas(page: Page): Promise<RawSvg> {
  return canvasSvg(page).evaluate(collectSvg as unknown as (node: SVGElement | HTMLElement) => RawSvg)
}

/**
 * 带电荷或孤对电子的图稿，预览是一张图片，里面装着同一份 SVG（起）。
 * 量之前把图片里的 SVG 按图片显示的大小放回预览区，量的还是用户看到的那张图。预览重画时会连同它一起换掉。
 */
async function inlinePreview(page: Page): Promise<void> {
  const host = page.getByTestId('style-preview-canvas')
  await expect(host.locator('svg, img').first()).toBeAttached()
  await host.evaluate(async (node) => {
    const image = node.querySelector('img')
    if (!image || node.querySelector('svg')) return
    await image.decode()
    const box = image.getBoundingClientRect()
    const holder = document.createElement('div')
    holder.innerHTML = decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1))
    const svg = holder.querySelector('svg')
    if (!svg) throw new Error('预览图片里没有 SVG')
    if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${parseFloat(svg.getAttribute('width')!)} ${parseFloat(svg.getAttribute('height')!)}`)
    svg.setAttribute('width', String(box.width))
    svg.setAttribute('height', String(box.height))
    image.style.display = 'none'
    node.insertBefore(svg, image)
  })
}

export async function measurePreview(page: Page): Promise<RawSvg> {
  await inlinePreview(page)
  await expect(previewSvg(page).locator('path[data-bondid]').first()).toBeAttached()
  return previewSvg(page).evaluate(collectSvg as unknown as (node: SVGElement | HTMLElement) => RawSvg)
}

/** 把预览的 SVG 按视图框原尺寸显示（1 个用户单位 = 1 CSS px）后再量，量完恢复：与 100% 的画布和导出文件同尺度。 */
export async function measurePreviewAtFullSize(page: Page): Promise<RawSvg> {
  await inlinePreview(page)
  const svg = previewSvg(page)
  await expect(svg.locator('path[data-bondid]').first()).toBeAttached()
  const saved = await svg.evaluate((node) => {
    const root = node as SVGSVGElement
    const before = { width: root.getAttribute('width'), height: root.getAttribute('height') }
    root.setAttribute('width', String(root.viewBox.baseVal.width))
    root.setAttribute('height', String(root.viewBox.baseVal.height))
    return before
  })
  try {
    return await measurePreview(page)
  } finally {
    await svg.evaluate((node, before) => {
      for (const [name, value] of Object.entries(before)) {
        if (value === null) node.removeAttribute(name)
        else node.setAttribute(name, value)
      }
    }, saved)
  }
}

let viewer: Browser | undefined

/** 用独立浏览器直接打开导出的 SVG 文件测量，等同于外部查看器读到的结果。 */
export async function measureSvgFile(filePath: string, screenshotPath?: string): Promise<RawSvg> {
  viewer ??= await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {})
  const page = await viewer.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 })
  try {
    await page.goto(pathToFileURL(filePath).href)
    const raw = await page.locator('svg').first().evaluate(collectSvg as unknown as (node: SVGElement | HTMLElement) => RawSvg)
    if (screenshotPath) {
      await mkdir(path.dirname(screenshotPath), { recursive: true })
      await page.screenshot({ path: screenshotPath })
    }
    return raw
  } finally {
    await page.close()
  }
}

export interface InkMargins { left: number; top: number; right: number; bottom: number; width: number; height: number }

/**
 * 把导出的 SVG 按文件自己的宽高放大栅格化，量出着墨区域到四边的距离（单位为输出 CSS px）。
 * 任何一边为 0 表示有笔画贴到了边上，可能被裁。放大后的位图写到 pngPath 供人工查看。
 */
export async function svgInkMargins(filePath: string, pngPath?: string, scale = 8): Promise<InkMargins> {
  viewer ??= await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {})
  const page = await viewer.newPage()
  try {
    const result = await page.evaluate(async ({ text, factor }) => {
      const image = new Image()
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth * factor
      canvas.height = image.naturalHeight * factor
      const context = canvas.getContext('2d')!
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let minX = canvas.width
      let minY = canvas.height
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
          const offset = (y * canvas.width + x) * 4
          if (data[offset] + data[offset + 1] + data[offset + 2] > 720) continue
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
      return {
        left: minX / factor, top: minY / factor, right: (canvas.width - 1 - maxX) / factor, bottom: (canvas.height - 1 - maxY) / factor,
        width: image.naturalWidth, height: image.naturalHeight, png: canvas.toDataURL('image/png'),
      }
    }, { text: await readFile(filePath, 'utf8'), factor: scale })
    const { png, ...margins } = result
    if (pngPath) {
      await mkdir(path.dirname(pngPath), { recursive: true })
      await writeFile(pngPath, Buffer.from(png.split(',')[1], 'base64'))
    }
    return margins
  } finally {
    await page.close()
  }
}

export async function closeStyleViewer(): Promise<void> {
  await viewer?.close()
  viewer = undefined
}

const distance = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
const midpoint = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const round = (value: number, digits = 3) => Number(value.toFixed(digits))

export interface StyleMetrics {
  /** 未被标签截短的单键线段长度，单位为 SVG 用户单位（100% 缩放时的 CSS px）。 */
  bondLength: number
  /** 所有未截短单键的长度，用于核对固定键长。 */
  singleBondLengths: number[]
  lineWidth: number
  lineWidths: number[]
  /** 双键两条线的垂直间距。 */
  doubleSpacing: number | null
  /** 楔键宽端宽度与楔长。 */
  wedgeWidth: number | null
  wedgeLength: number | null
  /** 虚楔短线条数、相邻短线中心间距、最宽短线长度。 */
  hashCount: number | null
  hashStep: number | null
  hashWidest: number | null
  /** 键 2 与键 3 的夹角（度）。 */
  chainAngle: number | null
  fontSize: number | null
  fontSizes: Record<string, number>
  subFontSize: number | null
  fontFamily: string | null
  ratios: { lineWidth: number; fontSize: number | null; doubleSpacing: number | null; wedgeWidth: number | null; hashStep: number | null }
}

/** 从采集结果计算键长、线宽、字号等实测值。只依赖输出的几何，不读配置。 */
export function metricsOf(raw: RawSvg): StyleMetrics {
  const plain = raw.paths.filter((item) => item.bondType === '1' && item.stereo === '0' && !item.unsupported && item.subpaths.length === 1 && item.subpaths[0].length === 2)
  const lengths = plain.map((item) => distance(item.subpaths[0][0], item.subpaths[0][1]))
  const bondLength = Math.max(...lengths)
  const full = lengths.filter((length) => length > bondLength * 0.97)
  const lineWidths = [...new Set(raw.paths.map((item) => item.strokeWidth))]

  const double = raw.paths.find((item) => item.bondType === '2' && item.subpaths.length === 2)
  let doubleSpacing: number | null = null
  if (double) {
    const [a, b] = double.subpaths[0]
    const point = midpoint(double.subpaths[1][0], double.subpaths[1][1])
    doubleSpacing = Math.abs((b[0] - a[0]) * (a[1] - point[1]) - (a[0] - point[0]) * (b[1] - a[1])) / distance(a, b)
  }

  const wedge = raw.paths.find((item) => item.stereo === '1' && item.subpaths.length === 1 && item.subpaths[0].length === 3)
  const wedgeWidth = wedge ? distance(wedge.subpaths[0][1], wedge.subpaths[0][2]) : null
  const wedgeLength = wedge ? distance(wedge.subpaths[0][0], midpoint(wedge.subpaths[0][1], wedge.subpaths[0][2])) : null

  const hash = raw.paths.find((item) => item.stereo === '6' && item.subpaths.length > 1)
  const hashCenters = hash?.subpaths.map((points) => midpoint(points[0], points[1])) ?? []
  const hashSteps = hashCenters.slice(1).map((center, index) => distance(center, hashCenters[index]))
  const hashWidths = hash?.subpaths.map((points) => distance(points[0], points[1])) ?? []

  const bond2 = raw.paths.find((item) => item.bondId === '2')
  const bond3 = raw.paths.find((item) => item.bondId === '3')
  let chainAngle: number | null = null
  if (bond2?.subpaths[0]?.length === 2 && bond3?.subpaths[0]?.length === 2 && bond2.bondType === '1' && bond3.bondType === '1') {
    const [p, q] = bond2.subpaths[0]
    const [r, s] = bond3.subpaths[0]
    const u = [p[0] - q[0], p[1] - q[1]]
    const v = [s[0] - r[0], s[1] - r[1]]
    chainAngle = Math.acos((u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]))) * 180 / Math.PI
  }

  const fontSizes: Record<string, number> = {}
  for (const item of raw.texts) fontSizes[item.text] ??= item.fontSize
  const symbol = raw.texts.find((item) => /^[A-Z][a-z]?$/.test(item.text))
  const subscript = raw.texts.find((item) => /^\d+$/.test(item.text))
  const fontSize = symbol?.fontSize ?? null
  const hashStep = hashSteps.length ? hashSteps.reduce((sum, step) => sum + step, 0) / hashSteps.length : null
  const lineWidth = plain[0]?.strokeWidth ?? Number.NaN
  return {
    bondLength: round(bondLength),
    singleBondLengths: full.map((length) => round(length)),
    lineWidth: round(lineWidth),
    lineWidths: lineWidths.map((width) => round(width)),
    doubleSpacing: doubleSpacing === null ? null : round(doubleSpacing),
    wedgeWidth: wedgeWidth === null ? null : round(wedgeWidth),
    wedgeLength: wedgeLength === null ? null : round(wedgeLength),
    hashCount: hash ? hash.subpaths.length : null,
    hashStep: hashStep === null ? null : round(hashStep),
    hashWidest: hashWidths.length ? round(Math.max(...hashWidths)) : null,
    chainAngle: chainAngle === null ? null : round(chainAngle, 2),
    fontSize,
    fontSizes,
    subFontSize: subscript?.fontSize ?? null,
    fontFamily: symbol?.fontFamily ?? null,
    ratios: {
      lineWidth: round(lineWidth / bondLength, 4),
      fontSize: fontSize === null ? null : round(fontSize / bondLength, 4),
      doubleSpacing: doubleSpacing === null ? null : round(doubleSpacing / bondLength, 4),
      wedgeWidth: wedgeWidth === null ? null : round(wedgeWidth / bondLength, 4),
      hashStep: hashStep === null ? null : round(hashStep / bondLength, 4),
    },
  }
}

export interface PhysicalMetrics {
  /** 1 个 SVG 用户单位对应的输出 CSS px（导出文件为 width/viewBox.width，画布和预览为 100% 缩放的 1）。 */
  pxPerUnit: number
  /** 屏幕显示倍率（画布缩放或预览自动适配）。 */
  screenScale: number
  bondLengthPt: number
  lineWidthPt: number
  fontSizePt: number | null
}

const PT_PER_CSS_PX = 72 / 96

/** 把用户单位换算为物理 pt。CSS 约定 96 px = 1 in = 72 pt。 */
export function physicalOf(raw: RawSvg, metrics: StyleMetrics, surface: 'canvas' | 'preview' | 'export'): PhysicalMetrics {
  const outputWidth = Number.parseFloat(raw.widthAttr ?? '')
  const pxPerUnit = surface === 'export' && raw.viewBox && Number.isFinite(outputWidth) ? outputWidth / raw.viewBox.width : 1
  return {
    pxPerUnit: round(pxPerUnit, 4),
    screenScale: round(raw.screenScale.x, 4),
    bondLengthPt: round(metrics.bondLength * pxPerUnit * PT_PER_CSS_PX),
    lineWidthPt: round(metrics.lineWidth * pxPerUnit * PT_PER_CSS_PX),
    fontSizePt: metrics.fontSize === null ? null : round(metrics.fontSize * pxPerUnit * PT_PER_CSS_PX),
  }
}

export async function loadVerificationStructure(page: Page): Promise<void> {
  await page.evaluate((ket) => window.ketcher!.setMolecule(ket), VERIFICATION_KET)
  await expect.poll(() => page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
  }))).toEqual({ atoms: VERIFICATION_ATOMS, bonds: VERIFICATION_BONDS })
  await expect(canvasSvg(page).locator('path[data-bondid]')).toHaveCount(VERIFICATION_BONDS)
}

/** 结构的模型坐标（相对首原子），用于核对打开、切换和保存重开没有改动结构。 */
export async function structureFingerprint(page: Page): Promise<string> {
  return page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const atoms = [...struct.atoms.values()]
    const origin = atoms[0]?.pp ?? { x: 0, y: 0 }
    const fixed = (value: number) => (Math.round(value * 1000) / 1000 + 0).toFixed(3)
    return JSON.stringify({
      atoms: atoms.map((atom) => [atom.label, fixed(atom.pp.x - origin.x), fixed(atom.pp.y - origin.y)]),
      bonds: [...struct.bonds.values()].map((bond) => [bond.begin, bond.end, bond.type, bond.stereo]),
    })
  })
}

/** 结构的绝对模型坐标，用于核对重设样式没有把结构挪动。 */
export async function absoluteCoordinates(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify([...window.ketcher!.editor.struct().atoms.values()]
    .map((atom) => [atom.label, (Math.round(atom.pp.x * 1000) / 1000 + 0).toFixed(3), (Math.round(atom.pp.y * 1000) / 1000 + 0).toFixed(3)])))
}

export async function fileCommand(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

export async function openStyleSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
  const dialog = page.getByRole('dialog', { name: '样式设计', exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

/** 从设置页显式载入内置的 ACS 1996 预设，由调用方决定应用或取消。 */
export async function loadAcsPreset(dialog: Locator): Promise<void> {
  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption('acs-1996')
  await dialog.getByRole('button', { name: '载入', exact: true }).click()
}

export async function newDocumentTab(page: Page): Promise<Locator> {
  const count = await page.getByRole('tab').count()
  await page.getByTestId('new-document-tab').click()
  const tab = page.getByRole('tab').nth(count)
  await waitForTabEditor(page, tab)
  return tab
}

export async function activateTab(page: Page, tab: Locator): Promise<void> {
  await tab.locator('.document-tab-name').click()
  await waitForTabEditor(page, tab)
}

export async function saveMold(page: Page, app: ElectronApplication | undefined, filePath: string, command = /^保存(?:\s|$)/): Promise<void> {
  const fileName = path.basename(filePath)
  const before = await page.title()
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.SaveDialogOptions
        const index = options.filters?.findIndex((filter) => filter.extensions.includes('mold')) ?? -1
        if (index < 0) throw new Error('保存对话框缺少 .mold 格式')
        return { canceled: false, filePath: target, filterIndex: index + 1 }
      }
    }, filePath)
    await fileCommand(page, command)
  } else {
    const downloading = page.waitForEvent('download', { timeout: 15_000 })
    await fileCommand(page, command)
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill(fileName)
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(filePath)
  }
  // Web 只下载一份副本，不算已保存，标题和星号保持原样（AC-003 的 F-090）。
  await expect(page).toHaveTitle(app ? `${fileName} - 分子设计（MolDesign）` : before, { timeout: 30_000 })
  await expect.poll(() => readFile(filePath).then((bytes) => bytes.length > 0, () => false)).toBe(true)
}

export async function openFile(page: Page, app: ElectronApplication | undefined, filePath: string): Promise<void> {
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, filePath)
  }
  const choosing = app ? undefined : page.waitForEvent('filechooser')
  await fileCommand(page, /^打开(?=\s|$)/)
  if (choosing) await (await choosing).setFiles(filePath)
  await expect(page).toHaveTitle(new RegExp(`^\\*?${path.basename(filePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} - `), { timeout: 30_000 })
  await expect(page.getByTestId('document-state')).not.toHaveText('正在处理文档')
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
}

export async function exportSvg(page: Page, app: ElectronApplication | undefined, filePath: string): Promise<string> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const run = async () => {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
    await page.locator('.full-menu-popup').getByRole('button', { name: /^导出 ▸$/ }).click()
    await page.locator('.full-menu-popup').getByRole('button', { name: '导出图片 SVG', exact: true }).click()
  }
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
    }, filePath)
    await run()
  } else {
    const downloading = page.waitForEvent('download', { timeout: 15_000 })
    await run()
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill(path.basename(filePath))
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(filePath)
  }
  await expect.poll(() => readFile(filePath, 'utf8').catch(() => '')).toContain('<svg')
  return readFile(filePath, 'utf8')
}

/** manifest.extensions.style 的原始内容（不经读取器白名单），即文件里实际保存的文档样式。 */
export async function storedStyle(filePath: string): Promise<Record<string, unknown> | undefined> {
  const files = unzipSync(new Uint8Array(await readFile(filePath)))
  const manifest = JSON.parse(strFromU8(files['manifest.json'])) as { extensions?: { style?: Record<string, unknown> } }
  return manifest.extensions?.style
}

export async function storedKet(filePath: string): Promise<string> {
  return strFromU8(unzipSync(new Uint8Array(await readFile(filePath)))['content.ket'])
}

export async function sha256(filePath: string): Promise<string> {
  return createHash('sha256').update(await readFile(filePath)).digest('hex')
}

/** 标签栏里各图稿的名称与修改标记。 */
export async function tabStates(page: Page): Promise<Array<{ name: string; dirty: boolean; selected: boolean }>> {
  return page.getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => {
    const name = tab.querySelector('.document-tab-name')?.textContent?.trim() ?? ''
    return { name: name.replace(/^\*/, ''), dirty: name.startsWith('*'), selected: tab.getAttribute('aria-selected') === 'true' }
  }))
}

const evidenceRoot = process.env.MOLDESIGN_STYLE_EVIDENCE_DIR

/** 证据目录：设置 MOLDESIGN_STYLE_EVIDENCE_DIR 时写到 <目录>/<项目>/<用例>，否则写到用例输出目录。 */
export function evidencePath(...segments: string[]): string {
  const info = test.info()
  if (!evidenceRoot) return info.outputPath('evidence', ...segments)
  const slug = info.title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60)
  return path.join(evidenceRoot, info.project.name, slug, ...segments)
}

export async function writeEvidence(name: string, value: unknown): Promise<string> {
  const target = evidencePath(name)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  return target
}

export async function screenshotEvidence(target: Page | Locator, name: string): Promise<string> {
  const file = evidencePath(name)
  await mkdir(path.dirname(file), { recursive: true })
  await target.screenshot({ path: file })
  return file
}
