import { expect, type Page } from '@playwright/test'
import { canvasSvg, type RawSvg } from './documentStyle'

/** 设置页预览固定渲染的示例：苯、乙醇、HCN 和 NH₃⁺，含杂原子、氢下标和电荷上标。 */
export const LABEL_SAMPLE = 'C1=CC=CC=C1.CCO.C#N.[NH3+]'
export const LABEL_SAMPLE_ATOMS = 12

export interface LabelMeasurement {
  surface: 'canvas' | 'preview' | 'export'
  text: string
  /** 引擎第一次量这个文字节点时，节点的计算字号。 */
  fontSize: string
  fontSizeAttr: string | null
}

/**
 * 记录引擎第一次量每个文字节点时节点的字号。包的是 Raphael 元素的公开 getBBox：引擎量标签、截键、排上下标都走它，
 * Raphael 自己对中文字走内部的 _getBBox，不会记进来。元素原型由所有画布共用，预览和导出的离屏画布也在记录范围内。
 */
export async function recordFirstLabelMeasurements(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Element = { type?: string; node: SVGGraphicsElement; paper: { canvas: SVGSVGElement } }
    const scope = window as unknown as { moldLabelMeasurements?: unknown[]; moldLabelNodes?: SVGGraphicsElement[] }
    const paper = window.ketcher!.editor.render.paper as unknown as { raphael: { el: { getBBox: (...args: unknown[]) => unknown; moldRecorder?: boolean } } }
    const prototype = paper.raphael.el
    scope.moldLabelMeasurements = []
    scope.moldLabelNodes = []
    if (prototype.moldRecorder) return
    prototype.moldRecorder = true
    const getBBox = prototype.getBBox
    const seen = new WeakSet<SVGGraphicsElement>()
    prototype.getBBox = function (this: Element, ...args: unknown[]) {
      if (this.type === 'text' && !seen.has(this.node) && (this.node.textContent ?? '').trim()) {
        seen.add(this.node)
        const host = this.paper.canvas
        scope.moldLabelNodes!.push(this.node)
        scope.moldLabelMeasurements!.push({
          surface: host.closest('[data-testid="style-preview-canvas"]') ? 'preview' : host.closest('.editor-tab-content') ? 'canvas' : 'export',
          text: (this.node.textContent ?? '').trim(),
          fontSize: getComputedStyle(this.node).fontSize,
          fontSizeAttr: this.node.getAttribute('font-size'),
        })
      }
      return getBBox.apply(this, args)
    }
  })
}

/**
 * 读回记录。onCanvasNow 为真时只留下现在还画在活动画布上的文字：打开文件时结构先按空白标签的样式画一遍，
 * 套上文件自己的样式后整张重画，前一遍的文字已经不在画布上。
 */
export async function firstLabelMeasurements(page: Page, onCanvasNow = false): Promise<LabelMeasurement[]> {
  return page.evaluate((current) => {
    const scope = window as unknown as { moldLabelMeasurements?: LabelMeasurement[]; moldLabelNodes?: SVGGraphicsElement[] }
    const records = scope.moldLabelMeasurements ?? []
    if (!current) return records
    return records.filter((_, index) => {
      const node = scope.moldLabelNodes?.[index]
      return node?.isConnected === true && node.closest('.editor-tab-content.active') !== null
    })
  }, onCanvasNow)
}

/** 用设置页预览同一条转换请求得到 KET，再原样放到画布上：预览、画布和导出画的是同一份坐标。 */
export async function loadLabelSample(page: Page): Promise<string> {
  const ket = await page.evaluate(async (smiles) => {
    const service = window.ketcher!.structService as unknown as { convert: (request: { struct: string; output_format: string }) => Promise<{ struct: string }> }
    const converted = (await service.convert({ struct: smiles, output_format: 'chemical/x-indigo-ket' })).struct
    await window.ketcher!.setMolecule(converted)
    return converted
  }, LABEL_SAMPLE)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(LABEL_SAMPLE_ATOMS)
  await expect(canvasSvg(page).locator('path[data-bondid]')).toHaveCount(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size))
  return ket
}

export interface CanvasLabelBox {
  atom: number
  text: string
  fontSize: string
  /** 文字节点现在的包围盒（画布用户单位）。 */
  now: { x: number; y: number; width: number; height: number }
  /** 与引擎画这个标签时记下的包围盒相比，四条边的最大差值；引擎没有记录时为 null。 */
  deviation: number | null
}

/** 画布上每个原子标签的文字：现在的包围盒，对照引擎绘制时量到并用来截键的包围盒。 */
export async function canvasLabelBoxes(page: Page): Promise<CanvasLabelBox[]> {
  return page.evaluate(() => {
    type Path = { type?: string; node: SVGGraphicsElement }
    type Box = { p0: { x: number; y: number }; p1: { x: number; y: number } }
    const render = window.ketcher!.editor.render
    const root = (render.paper as unknown as { canvas: SVGSVGElement }).canvas
    const inverse = root.getCTM()!.inverse()
    const result: Array<{ atom: number; text: string; fontSize: string; now: { x: number; y: number; width: number; height: number }; deviation: number | null }> = []
    ;(render.ctab.atoms as unknown as Map<number, { visel: { paths: Path[]; boxes: Box[] } }>).forEach((atom, id) => {
      for (const path of atom.visel.paths) {
        if (path.type !== 'text' || !(path.node.textContent ?? '').trim()) continue
        const box = path.node.getBBox()
        const matrix = inverse.multiply(path.node.getCTM()!)
        const p0 = new DOMPoint(box.x, box.y).matrixTransform(matrix)
        const p1 = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(matrix)
        const deviations = atom.visel.boxes.map((stored) => Math.max(
          Math.abs(stored.p0.x - p0.x), Math.abs(stored.p0.y - p0.y), Math.abs(stored.p1.x - p1.x), Math.abs(stored.p1.y - p1.y),
        ))
        result.push({
          atom: id,
          text: (path.node.textContent ?? '').trim(),
          fontSize: getComputedStyle(path.node).fontSize,
          now: { x: p0.x, y: p0.y, width: p1.x - p0.x, height: p1.y - p0.y },
          deviation: deviations.length ? Math.min(...deviations) : null,
        })
      }
    })
    return result
  })
}

const round = (value: number, digits = 3) => Number(value.toFixed(digits))

type Point = [number, number]
type Rect = { x: number; y: number; width: number; height: number }

function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  const cross = (o: Point, p: Point, q: Point) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0])
  const toSegment = (p: Point, s: Point, e: Point) => {
    const length = (e[0] - s[0]) ** 2 + (e[1] - s[1]) ** 2
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - s[0]) * (e[0] - s[0]) + (p[1] - s[1]) * (e[1] - s[1])) / length))
    return Math.hypot(p[0] - s[0] - t * (e[0] - s[0]), p[1] - s[1] - t * (e[1] - s[1]))
  }
  const crosses = cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0
  return crosses ? 0 : Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b))
}

function segmentToRect(a: Point, b: Point, rect: Rect): number {
  const inside = (p: Point) => p[0] >= rect.x && p[0] <= rect.x + rect.width && p[1] >= rect.y && p[1] <= rect.y + rect.height
  if (inside(a) || inside(b)) return 0
  const corners: Point[] = [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x + rect.width, rect.y + rect.height], [rect.x, rect.y + rect.height]]
  return Math.min(...corners.map((corner, index) => segmentDistance(a, b, corner, corners[(index + 1) % 4])))
}

export interface LabelGeometry {
  fontSizes: number[]
  fontFamilies: string[]
  /** 每个文字的包围盒，坐标相对 0 号键的起点。 */
  labels: Array<{ text: string; fontSize: number; x: number; y: number; width: number; height: number }>
  /** 每个文字的包围盒到最近一根键的描边外缘的距离；不大于 0 表示键压到了字。 */
  clearances: Array<{ text: string; bond: string | null; clearance: number }>
  minClearance: number
  /** 氢下标和电荷上标相对所属原子符号的竖向位移，以符号包围盒高度为 1。引擎的规则是下标 +0.2、电荷 −0.3。 */
  scripts: Array<{ text: string; base: string; shift: number }>
  /** 每根键的端点，坐标相对 0 号键的起点。 */
  bonds: Array<{ bond: string | null; points: number[][] }>
}

/** 从一处输出采集到的键和文字算出标签的字号、位置、与键的间隙和上下标位移。只依赖输出的几何。 */
export function labelGeometry(raw: RawSvg): LabelGeometry {
  const anchor = raw.paths.find((item) => item.bondId === '0')?.subpaths[0]?.[0] ?? [0, 0]
  const center = (box: Rect) => [box.x + box.width / 2, box.y + box.height / 2]
  const symbols = raw.texts.filter((item) => /^[A-Z][a-z]?$/.test(item.text) && item.text !== 'H')
  const clearances = raw.texts.map((item) => {
    let best = { bond: null as string | null, clearance: Number.POSITIVE_INFINITY }
    for (const path of raw.paths) {
      for (const points of path.subpaths) {
        for (let index = 0; index + 1 < points.length; index += 1) {
          const clearance = segmentToRect(points[index] as Point, points[index + 1] as Point, item.box) - path.strokeWidth / 2
          if (clearance < best.clearance) best = { bond: path.bondId, clearance }
        }
      }
    }
    return { text: item.text, bond: best.bond, clearance: round(best.clearance) }
  })
  const scripts = raw.texts.filter((item) => /^(\d+|[+-])$/.test(item.text)).map((item) => {
    const [x, y] = center(item.box)
    const base = [...symbols].sort((a, b) => Math.hypot(center(a.box)[0] - x, center(a.box)[1] - y) - Math.hypot(center(b.box)[0] - x, center(b.box)[1] - y))[0]
    return { text: item.text, base: base.text, shift: round((y - center(base.box)[1]) / base.box.height, 4) }
  })
  return {
    fontSizes: [...new Set(raw.texts.map((item) => item.fontSize))],
    fontFamilies: [...new Set(raw.texts.map((item) => item.fontFamily))],
    labels: raw.texts.map((item) => ({
      text: item.text, fontSize: item.fontSize,
      x: round(item.box.x - anchor[0]), y: round(item.box.y - anchor[1]), width: round(item.box.width), height: round(item.box.height),
    })),
    clearances,
    minClearance: Math.min(...clearances.map((item) => item.clearance)),
    scripts,
    bonds: raw.paths.map((item) => ({ bond: item.bondId, points: item.subpaths.flat().map(([x, y]) => [round(x - anchor[0]), round(y - anchor[1])]) })),
  }
}

/** 两处输出之间，同一个文字的包围盒和同一根键的端点最多相差多少（用户单位）。 */
export function geometryDeviation(a: LabelGeometry, b: LabelGeometry): { labels: number; bonds: number } {
  const labels = a.labels.map((label, index) => {
    const other = b.labels[index]
    return other?.text === label.text
      ? Math.max(Math.abs(label.x - other.x), Math.abs(label.y - other.y), Math.abs(label.width - other.width), Math.abs(label.height - other.height))
      : Number.POSITIVE_INFINITY
  })
  const bonds = a.bonds.map((bond, index) => {
    const other = b.bonds[index]
    if (other?.bond !== bond.bond || other.points.length !== bond.points.length) return Number.POSITIVE_INFINITY
    return Math.max(0, ...bond.points.map(([x, y], point) => Math.max(Math.abs(x - other.points[point][0]), Math.abs(y - other.points[point][1]))))
  })
  return {
    labels: a.labels.length === b.labels.length ? round(Math.max(0, ...labels)) : Number.POSITIVE_INFINITY,
    bonds: a.bonds.length === b.bonds.length ? round(Math.max(0, ...bonds)) : Number.POSITIVE_INFINITY,
  }
}

/** 文件的 viewBox 四边到内容的距离：文字按包围盒，键按端点外扩半个线宽。任何一边为负表示内容被裁。 */
export function contentMargins(raw: RawSvg): { left: number; top: number; right: number; bottom: number } | null {
  if (!raw.viewBox) return null
  const xs: number[] = []
  const ys: number[] = []
  for (const item of raw.texts) {
    xs.push(item.box.x, item.box.x + item.box.width)
    ys.push(item.box.y, item.box.y + item.box.height)
  }
  for (const path of raw.paths) {
    for (const [x, y] of path.subpaths.flat()) {
      xs.push(x - path.strokeWidth / 2, x + path.strokeWidth / 2)
      ys.push(y - path.strokeWidth / 2, y + path.strokeWidth / 2)
    }
  }
  return {
    left: round(Math.min(...xs) - raw.viewBox.x),
    top: round(Math.min(...ys) - raw.viewBox.y),
    right: round(raw.viewBox.x + raw.viewBox.width - Math.max(...xs)),
    bottom: round(raw.viewBox.y + raw.viewBox.height - Math.max(...ys)),
  }
}
