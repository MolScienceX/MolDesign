/** New canvas text uses one fixed document-space measure for editing, reflow and SVG. */
export const PARAGRAPH_WIDTH = 240

export type Alignment = 'left' | 'center' | 'right' | 'justify'

export function paragraphAlignment(value: unknown): Alignment | undefined {
  if (typeof value === 'number') return ([undefined, 'left', 'center', 'right', 'justify'] as const)[value]
  return value === 'left' || value === 'center' || value === 'right' || value === 'justify' ? value : undefined
}

interface TextRun {
  text: string
  type: string
  format?: number
  font?: string
  style?: string
}

interface Paragraph {
  children: TextRun[]
  alignment?: Alignment
  format?: string | number
}

function textParagraphs(content: string): Paragraph[] {
  try {
    const children: unknown = JSON.parse(content)?.root?.children
    return Array.isArray(children) ? children.filter(p => p?.type === 'paragraph' && Array.isArray(p.children)) : []
  } catch { return [] }
}

interface CanvasText {
  content: string
  position: { x: number; y: number }
}

/** KET v2 writes alignment from paragraph.alignment but reads it into format.
 * KET v2 accepts left, center and right. For justification or underline use
 * Ketcher's lossless text/data
 * representation, which carries the Lexical document and object coordinates. */
export function retainParagraphFormats(ket: string, texts: CanvasText[]): string {
  if (!texts.length) return ket
  const document = JSON.parse(ket)
  const entries = (document.root?.nodes ?? []).map((node: { $ref?: string }) => node.$ref ? document[node.$ref] : node)
  let changed = false
  let index = 0
  for (const entry of entries) {
    if (entry?.type !== 'text') continue
    const source = texts[index++]
    if (!source || !entry.boundingBox || !Array.isArray(entry.paragraphs)) continue
    const { x, y, width, height } = entry.boundingBox
    if (Math.abs(x - source.position.x) > 0.001 || Math.abs(y + source.position.y) > 0.001) continue
    const paragraphs = textParagraphs(source.content)
    if (paragraphs.length !== entry.paragraphs.length) continue
    if (paragraphs.some(p => paragraphAlignment(p.alignment ?? p.format) === 'justify' || p.children.some(run => (run.format ?? 0) & 8))) {
      entry.data = {
        position: { x, y, z: 0 },
        pos: [{ x, y }, { x, y: y - height }, { x: x + width, y: y - height }, { x: x + width, y }],
        content: source.content,
      }
      delete entry.boundingBox
      delete entry.paragraphs
      changed = true
    } else paragraphs.forEach((p, i) => {
      const alignment = paragraphAlignment(p.alignment ?? p.format)
      if (alignment && entry.paragraphs[i].alignment !== alignment) {
        entry.paragraphs[i].alignment = alignment
        changed = true
      }
    })
  }
  return changed ? JSON.stringify(document) : ket
}

interface TextOptions {
  fontszInPx: number
  microModeScale: number
  font: string
}

const rendered = new WeakMap<SVGTextElement, { signature: string; firstChild: ChildNode | null }>()
const svgNamespace = 'http://www.w3.org/2000/svg'

/** DOM Range and the SVG text baseline use different origins. Measure their offset
 * with a zero-height inline box on the same baseline, in the current font. */
function baselineOffset(host: HTMLElement, style: CSSStyleDeclaration): number {
  const line = document.createElement('span')
  line.style.cssText = 'position:absolute;white-space:nowrap;'
  line.style.font = style.font
  const sample = document.createTextNode('M')
  const baseline = document.createElement('i')
  baseline.style.cssText = 'display:inline-block;width:0;height:0'
  line.append(sample, baseline)
  host.append(line)
  const range = document.createRange()
  range.selectNodeContents(sample)
  const result = baseline.getBoundingClientRect().top - range.getBoundingClientRect().top
  line.remove()
  return result
}

function appendRun(block: HTMLElement, run: TextRun): HTMLElement {
  const span = document.createElement('span')
  // Read only visual properties which our editor supports from a saved style.
  const style = document.createElement('span').style
  style.cssText = run.style ?? ''
  span.style.fontFamily = run.font || style.fontFamily
  span.style.fontSize = style.fontSize
  const format = run.format ?? 0
  if (format & 1) span.style.fontWeight = 'bold'
  if (format & 2) span.style.fontStyle = 'italic'
  if (format & 8) span.style.textDecoration = 'underline'
  let parent = block
  if (format & (32 | 64)) {
    parent = document.createElement(format & 32 ? 'sub' : 'sup')
    block.append(parent)
  }
  parent.append(span)
  span.append(document.createTextNode(run.text))
  return span
}

function drawRun(node: SVGTextElement, span: HTMLElement, host: HTMLElement, origin: DOMPoint, baselines: Map<string, number>) {
  const style = getComputedStyle(span)
  let ascent = baselines.get(style.font)
  if (ascent === undefined) {
    ascent = baselineOffset(host, style)
    baselines.set(style.font, ascent)
  }
  node.style.fontFamily = style.fontFamily
  node.style.fontSize = style.fontSize
  node.setAttribute('font-size', style.fontSize)
  node.style.fontWeight = style.fontWeight
  node.style.fontStyle = style.fontStyle
  node.style.textDecoration = span.style.textDecoration
  node.setAttribute('xml:space', 'preserve')
  const root = host.getBoundingClientRect()
  const text = span.firstChild as Text
  const range = document.createRange()
  const parts = document.createDocumentFragment()
  // Preserve shaping within words. Split only when the browser wraps a token
  // or justifies a script without spaces (for example Chinese).
  const tokens = text.data.match(/\s+|[\u2e80-\u9fff\uf900-\ufaff]|[^\s\u2e80-\u9fff\uf900-\ufaff]+/gu) ?? []
  let offset = 0
  const place = (start: number, end: number) => {
    range.setStart(text, start)
    range.setEnd(text, end)
    const bounds = range.getBoundingClientRect()
    const part = document.createElementNS(svgNamespace, 'tspan')
    part.setAttribute('x', String(origin.x + bounds.left - root.left))
    part.setAttribute('y', String(origin.y + bounds.top - root.top + ascent))
    part.textContent = text.data.slice(start, end)
    parts.append(part)
  }
  for (const token of tokens) {
    range.setStart(text, offset)
    range.setEnd(text, offset + token.length)
    if (range.getClientRects().length <= 1 && !token.includes('\n')) place(offset, offset + token.length)
    else {
      let pos = offset
      for (const char of token) {
        if (char !== '\n') place(pos, pos + char.length)
        pos += char.length
      }
    }
    offset += token.length
  }
  node.replaceChildren(parts)
}

export function layoutParagraphs(container: HTMLElement, texts: ReadonlyMap<number, CanvasText>, options: TextOptions): void {
  if (!texts?.size) return
  const groups = new Map<number, SVGTextElement[]>()
  for (const node of container.querySelectorAll<SVGTextElement>('text[data-text-id]')) {
    const id = Number(node.dataset.textId)
    const list = groups.get(id) ?? []
    list.push(node)
    groups.set(id, list)
  }
  for (const [id, nodes] of groups) {
    const text = texts.get(id)
    if (!text) continue
    const signature = [text.content, options.font, options.fontszInPx, options.microModeScale, text.position.x, text.position.y].join('|')
    if (nodes.every(node => {
      const cached = rendered.get(node)
      return cached?.signature === signature && cached.firstChild === node.firstChild
    })) continue
    const paragraphs = textParagraphs(text.content)
    if (!paragraphs.some(p => paragraphAlignment(p.alignment ?? p.format))) {
      nodes.forEach(node => rendered.set(node, { signature, firstChild: node.firstChild }))
      continue
    }
    const host = document.createElement('div')
    host.className = 'mold-paragraph-layout'
    host.style.cssText = 'position:fixed;left:-30000px;top:0;visibility:hidden;'
    host.style.width = `${PARAGRAPH_WIDTH}px`
    host.style.fontFamily = options.font || 'Arial'
    host.style.fontSize = `${Math.trunc(options.fontszInPx)}px`
    document.body.append(host)
    try {
      const spans: HTMLElement[] = []
      for (const paragraph of paragraphs) {
        const block = document.createElement('div')
        block.style.textAlign = paragraphAlignment(paragraph.alignment ?? paragraph.format) ?? 'left'
        host.append(block)
        const runs = paragraph.children.filter(run => run.type === 'text')
        if (runs.length) spans.push(...runs.map(run => appendRun(block, run)))
        else spans.push(appendRun(block, { type: 'text', text: '\u00a0' }))
      }
      const firstMatrix = nodes[0].getCTM()
      if (!firstMatrix || nodes.length !== spans.length) continue
      const first = paragraphs[0].children.find(run => run.type === 'text')
      const firstSize = parseFloat(/font-size:\s*([\d.]+)px/.exec(first?.style ?? '')?.[1] ?? '') || options.fontszInPx
      const format = first?.format ?? 0
      const shift = format & 32 ? firstSize / 4 : format & 64 ? -firstSize / 3 : 0
      const anchor = new DOMPoint(text.position.x * options.microModeScale, text.position.y * options.microModeScale - shift).matrixTransform(firstMatrix)
      const baselines = new Map<string, number>()
      nodes.forEach((node, index) => {
        const matrix = node.getCTM()
        if (!matrix) return
        drawRun(node, spans[index], host, anchor.matrixTransform(matrix.inverse()), baselines)
        rendered.set(node, { signature, firstChild: node.firstChild })
      })
    } finally { host.remove() }
  }
}
