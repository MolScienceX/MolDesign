// 原生已有按钮的工具必须通过 clickCommand(testId) 调用；editor.tool 只用于 bracket 等自绘或没有原生入口的工具。
import { KetSerializer, RenderStruct, Scale, Vec2, type Ketcher } from 'ketcher-core'
import { bracketPaths, bracketTransform, ensurePlateLanes, normalizeBracket, normalizePlate, plateBaselineY, plateColumns, plateFrontY, plateLaneCenter, plateNameLines, plateTextLayout, plateSpotY, type PlateObject, normalizeEquipment, type EquipmentObject } from '../services/document/graphics'
import { scopedEquipmentMarkup } from '../services/document/equipmentSource'
import { EQUIPMENT_BY_KIND } from '../services/document/equipmentCatalog'
import { applyEditorOptions } from './editorOptions'
import { convertRenderOptions } from './renderOptions'
import { markNominalFont, writeNominalFontSizes } from './nominalFont'
import { layoutCharges } from './chargeLayout'
import { layoutParagraphs } from './paragraphLayout'
import { message } from '../../../../shared/i18n'

export type MolToolName =
  | 'hand' | 'select' | 'eraser' | 'atom' | 'bond' | 'chain' | 'template'
  | 'charge' | 'reactionarrow' | 'reactionplus' | 'reactionmap' | 'reactionunmap'
  | 'sgroup' | 'simpleobject' | 'text' | 'images' | 'rotate' | 'rgroupatom'
  | 'rgroupfragment' | 'apoint' | 'attach' | 'enhancedStereo' | 'paste' | 'bracket' | 'radical' | 'lonePair'

export type KetcherOptions = Record<string, unknown>

export interface EntityRef {
  atoms?: number[]
  bonds?: number[]
  texts?: number[]
  rxnArrows?: number[]
  rxnPluses?: number[]
  simpleObjects?: number[]
  images?: number[]
  multitailArrows?: number[]
  rgroupAttachmentPoints?: number[]
  frags?: number[]
  enhancedFlags?: number[]
}

export const BASE_ZOOM = 1.5

/**
 * 矢量导出的固定参考比例：SVG/EMF 物理尺寸必须与画布当前 zoom 解耦，
 * 不随用户缩放或全览结果变化。BASE_ZOOM 仅用于屏幕渲染，不能用于导出。
 */
export const EXPORT_REFERENCE_ZOOM = 1

/** 结构标签按规范化后的字符计数：Unicode 上下标数字折成 ASCII 数字。 */
export function canonicalLabelText(text: string): string {
  return text
    .replace(/[₀-₉]/g, (digit) => String(digit.charCodeAt(0) - '₀'.charCodeAt(0)))
    .replace(/[⁰¹²³⁴-⁹]/g, (digit) => {
      const superscripts: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' }
      return superscripts[digit] ?? digit
    })
}

interface ResolvedAtomLabelRun {
  fontFamily?: string
  fontSize?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  superscript?: boolean
  subscript?: boolean
  color?: string
}

function resolveAtomLabelChar(style: AtomLabelStyle, index: number): ResolvedAtomLabelRun {
  const run: ResolvedAtomLabelRun = {}
  if (style.fontFamily) run.fontFamily = style.fontFamily
  if (style.underline) run.underline = true
  if (style.color) run.color = style.color
  for (const item of style.runs ?? []) {
    if (index < item.start || index >= item.end) continue
    if (item.fontFamily) run.fontFamily = item.fontFamily
    if (item.fontSize !== undefined) run.fontSize = item.fontSize
    if (item.bold) run.bold = true
    if (item.italic) run.italic = true
    if (item.underline) run.underline = true
    if (item.superscript) run.superscript = true
    if (item.subscript) run.subscript = true
    if (item.color) run.color = item.color
  }
  return run
}

function atomLabelRunKey(run: ResolvedAtomLabelRun): string {
  return [run.fontFamily ?? '', run.fontSize ?? '', run.bold ? 1 : 0, run.italic ? 1 : 0, run.underline ? 1 : 0, run.superscript ? 1 : 0, run.subscript ? 1 : 0, run.color ?? ''].join('|')
}

function atomLabelBaselineShift(run: ResolvedAtomLabelRun): number {
  if (run.superscript) return -(run.fontSize ?? 13) * 0.55
  if (run.subscript) return (run.fontSize ?? 13) * 0.35
  return 0
}

/** Raphael 把字体写成 `font` 简写；导出给 Office 时要把粗体落成独立的 font-weight。 */
function expandFontShorthand(element: SVGElement): void {
  if (!element.style.font) return
  const computed = getComputedStyle(element)
  const family = element.style.fontFamily || computed.fontFamily
  const size = element.style.fontSize || computed.fontSize
  const style = element.style.fontStyle || computed.fontStyle
  element.style.font = ''
  if (family) element.style.fontFamily = family
  if (size) element.style.fontSize = size
  if (style && style !== 'normal') element.style.fontStyle = style
}

function applyAtomLabelRunToElement(element: SVGElement, run: ResolvedAtomLabelRun, exactDy?: number, baseDy?: number): void {
  if (run.bold) expandFontShorthand(element)
  if (run.fontFamily) element.style.fontFamily = run.fontFamily
  // ACS 标称字号用 `!important` 固定在 text 上；逐字符字号必须同样带 important 才能覆盖。
  if (run.fontSize) element.style.setProperty('font-size', `${run.fontSize}px`, 'important')
  if (run.bold) element.style.fontWeight = 'bold'
  if (run.italic) element.style.fontStyle = 'italic'
  if (run.underline) element.style.textDecoration = 'underline'
  if (run.color) element.style.fill = run.color
  const target = element.localName === 'text' ? element.querySelector('tspan') : element
  if (exactDy !== undefined) {
    if (target) target.setAttribute('dy', String(exactDy))
    return
  }
  if (!run.superscript && !run.subscript) {
    if (baseDy !== undefined && target) target.setAttribute('dy', String(baseDy))
    return
  }
  const dy = (baseDy ?? 0) + atomLabelBaselineShift(run)
  if (target) {
    target.setAttribute('dy', String(dy))
    return
  }
  if (element.localName !== 'text') return
  const tspan = element.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'tspan')
  tspan.textContent = element.textContent ?? ''
  tspan.setAttribute('dy', String(dy))
  element.textContent = ''
  element.append(tspan)
}

export interface AtomLabelRun {
  /** 字符区间，按规范化后的标签文本计数（Unicode 上下标数字按 ASCII 计）。 */
  start: number
  end: number
  fontFamily?: string
  fontSize?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  superscript?: boolean
  subscript?: boolean
  color?: string
}

export interface AtomLabelStyle {
  fontFamily?: string
  underline?: boolean
  color?: string
  runs?: AtomLabelRun[]
  /** 显示在原子上的带圈电荷；电荷值仍由 atom.charge 保存。 */
  chargeCircle?: boolean
  chargeScale?: number
  /** 手动定位相对原子中心，以模型坐标保存。缺省时随骨架自动定位。 */
  chargeOffset?: { x: number; y: number }
  /** 附着在原子上的孤对电子绘图标记。 */
  lonePair?: boolean
  lonePairScale?: number
  lonePairOffset?: { x: number; y: number }
  radicalScale?: number
  radicalOffset?: { x: number; y: number }
}

export interface ColorOverrideMap {
  mol: string
  atoms: Record<number, string>
  bonds: Record<number, string>
  atomLabels?: Record<number, AtomLabelStyle>
  bondWidths?: Record<number, number>
}

export interface HighlightData extends EntityRef {
  color: string
  kind?: 'glow' | 'ring'
}

export interface StructBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export const HIGHLIGHT_COLORS = [
  '#FFCDD2', '#F8BBD0', '#E1BEE7', '#BBDEFB',
  '#C8E6C9', '#FFF9C4', '#FFE0B2', '#D7CCC8',
]

export function calculateStructBounds(points: Array<{ x: number; y: number }>): StructBounds | null {
  if (points.length === 0) return null
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

const IGNORED_CANVAS_LAYERS = ['backgroundLayer', 'imagesLayer', 'selectionLayer', 'mold-grid', 'mold-visual-glow']

/**
 * 导出测量时要忽略的非内容元素：Ketcher 的背景层/图片层是整幅 rect（800×800），
 * 一旦计入包围盒，复制到 Office 就会出现大面积空白（用户报告的第 13 条）。
 */
export function isMeasurableElement(element: Element): boolean {
  if (element.closest?.('defs')) return false
  if (element.closest?.('g.mold-grid')) return false
  return !IGNORED_CANVAS_LAYERS.some((name) => element.classList.contains(name))
}

export function visibleCanvasBounds(canvas: SVGSVGElement): { bounds: StructBounds; fontSize: number } | null {
  const rootMatrix = canvas.getCTM()?.inverse()
  if (!rootMatrix) return null
  const points: Array<{ x: number; y: number }> = []
  let fontSize = 12
  const elements = canvas.querySelectorAll<SVGGraphicsElement>('path, text, circle, rect, ellipse, image')
  for (const element of elements) {
    if (!isMeasurableElement(element)) continue
    const style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue
    const bounds = element.getBBox()
    const matrix = element.getCTM()
    if (!matrix || (bounds.width === 0 && bounds.height === 0)) continue
    const textPadding = element.tagName.toLowerCase() === 'text' ? bounds.height * 0.15 : 0
    if (textPadding > 0) fontSize = Math.max(fontSize, Number.parseFloat(style.fontSize) || bounds.height)
    const transform = rootMatrix.multiply(matrix)
    for (const [x, y] of [[bounds.x, bounds.y - textPadding], [bounds.x + bounds.width, bounds.y - textPadding], [bounds.x, bounds.y + bounds.height + textPadding], [bounds.x + bounds.width, bounds.y + bounds.height + textPadding]]) {
      const point = new DOMPoint(x, y).matrixTransform(transform)
      if (Number.isFinite(point.x) && Number.isFinite(point.y)) points.push(point)
    }
  }
  const bounds = calculateStructBounds(points)
  return bounds ? { bounds, fontSize } : null
}

interface RemovableShape {
  remove?: () => void
  node?: SVGElement
}

interface SelectionRenderHook {
  options?: Record<string, unknown>
  selectionRectangle?: (...args: unknown[]) => unknown
  selectionPolygon?: (...args: unknown[]) => unknown
}

function isRemovableShape(value: unknown): value is RemovableShape {
  return typeof value === 'object' && value !== null && typeof (value as RemovableShape).remove === 'function'
}

export class EditorAdapter {
  private static readonly initializedZoom = new WeakSet<Ketcher>()
  private activeTool: string = 'select'
  private activeToolId = 'select:rectangle'
  private activeToolOpts: unknown = 'rectangle'
  private pendingPlacement?: AbortController
  private colorFrame = 0
  private overrides: ColorOverrideMap = { mol: 'mol0', atoms: {}, bonds: {} }
  private visualHighlights: HighlightData[] = []
  private readonly changeSubscription: ReturnType<Ketcher['editor']['subscribe']>
  private readonly canvasObserver?: MutationObserver
  private render?: SelectionRenderHook
  private hookedRender?: SelectionRenderHook
  private hookedRectangle?: (...args: unknown[]) => unknown
  private hookedPolygon?: (...args: unknown[]) => unknown
  private selectionShape: RemovableShape | null = null
  /** 首次手势前确保渲染实例已就绪（构造时 render 可能尚未创建）。 */
  private readonly ensureSelectionHooks = () => this.installSelectionHooks()
  /** 原生选择工具的 Esc 不结束引擎拖选；只移掉本编辑器当前手势的临时图形。 */
  private readonly dismissSelectionOutline = (event: Event) => {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return
    const shape = this.selectionShape
    this.selectionShape = null
    shape?.remove?.()
  }

  constructor(
    private readonly ketcher: Ketcher,
    private readonly container: HTMLElement,
  ) {
    if (typeof this.ketcher.editor.zoom === 'function' && !EditorAdapter.initializedZoom.has(ketcher)) {
      this.ketcher.editor.zoom(BASE_ZOOM)
      EditorAdapter.initializedZoom.add(ketcher)
    }
    this.installSelectionHooks()
    const stereoEvent = (this.ketcher.editor as unknown as {
      event?: { enhancedStereoEdit?: { handlers?: unknown[]; add?: (handler: (init: { stereoLabel?: string | null }) => Promise<string | null>) => void } }
    }).event?.enhancedStereoEdit
    if (stereoEvent && Array.isArray(stereoEvent.handlers)) stereoEvent.handlers.length = 0
    stereoEvent?.add?.((init) => new Promise<string | null>((resolve) => {
      window.dispatchEvent(new CustomEvent('moldesign:stereo-edit', {
        detail: { initial: init?.stereoLabel ?? null, resolve },
      }))
    }))
    // 选项刷新后的轮廓样式由已有的 change 订阅和 pointerdown 捕获恢复。
    this.changeSubscription = this.ketcher.editor.subscribe(
      'change',
      () => {
        // 切标签/重建渲染后 render 实例可能变化，重新挂上当前实例的挂钩。
        this.installSelectionHooks()
        this.applyColorOverrides(this.overrides)
      },
    )
    if (typeof MutationObserver !== 'undefined') {
      this.canvasObserver = new MutationObserver((changes) => {
        // Drawing our own overlays must not schedule another redraw indefinitely.
        if (changes.every(change => [...change.addedNodes, ...change.removedNodes].every(node =>
          node instanceof SVGElement && node.matches('.mold-visual-glow, .mold-ring-fill')))) return
        const { render } = this.ketcher.editor
        layoutParagraphs(this.container, this.ketcher.editor.struct().texts, render.options)
        this.applyColorOverrides(this.overrides)
      })
      this.canvasObserver.observe(this.container, { childList: true, subtree: true })
    }
    if (typeof this.container.addEventListener === 'function') this.container.addEventListener('pointerdown', this.ensureSelectionHooks, true)
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('keydown', this.dismissSelectionOutline, true)
  }

  dispose(): void {
    this.cancelCanvasPlacement()
    cancelAnimationFrame(this.colorFrame)
    this.canvasObserver?.disconnect()
    if (typeof this.container.removeEventListener === 'function') this.container.removeEventListener('pointerdown', this.ensureSelectionHooks, true)
    const shape = this.selectionShape
    this.selectionShape = null
    shape?.remove?.()
    this.restoreSelectionHooks()
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('keydown', this.dismissSelectionOutline, true)
    try {
      this.ketcher.editor.unsubscribe('change', this.changeSubscription)
    } catch (error) {
      console.warn('编辑器实例已销毁，跳过重复退订。', error)
    }
  }

  selectTool(name: MolToolName, opts?: unknown, activeId?: string, nativeTestId?: string): void {
    this.cancelCanvasPlacement()
    const previous = { tool: this.activeTool, opts: this.activeToolOpts, id: this.activeToolId }
    const editor = this.ketcher.editor as unknown as {
      tool: (name?: string, opts?: unknown) => unknown
      selection?: () => unknown
    }
    const previousEngineTool = editor.tool()
    const previousSelection = editor.selection?.() ?? null
    try {
      const customTool = name === 'bracket' || name === 'text'
      const nativeButton = !customTool && nativeTestId ? this.container.querySelector(`[data-testid="${nativeTestId}"]`) : null
      if (nativeButton !== null && nativeButton instanceof HTMLButtonElement && !nativeButton.disabled) {
        nativeButton.click()
      } else {
        const toolArgs = customTool ? undefined : opts ?? (name === 'select' ? 'rectangle' : name === 'eraser' ? 1 : undefined)
        let result = editor.tool(customTool ? 'hand' : name, toolArgs)
        const completedEnhancedStereo = name === 'enhancedStereo'
        // 有选区时 null 表示一次性修改已执行或正在等待确认，原工具未被替换，不能重试。
        if (result === null && previousSelection && !customTool && !completedEnhancedStereo) {
          window.dispatchEvent(new CustomEvent('moldesign:tool-change'))
          return
        }
        // 上游对"同一工具只换参数"（如键型族）可能直接返回 null。先切回 select 强制重建，再重试一次；
        // 仍失败才算真的失败（避免把 null 当成功——1.6 的教训——也避免一次误判让下一笔用回上一个工具）。
        if (result === null && !customTool && !completedEnhancedStereo) {
          editor.tool('select')
          result = editor.tool(name, toolArgs)
        }
        if (result === null && !customTool && !completedEnhancedStereo) throw new Error('编辑器未接受该工具，请检查当前选区或操作状态。')
      }
      this.activeTool = name
      this.activeToolOpts = opts
      this.activeToolId = activeId ?? (name === 'select' ? `select:${opts ?? 'rectangle'}` : name)
      // 工具切换成功后广播：命令栏高亮、画完自动选中等订阅者都依赖它
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('moldesign:tool-change'))
      }
    } catch (error) {
      if (editor.tool() !== previousEngineTool) {
        const customPrevious = previous.tool === 'bracket' || previous.tool === 'text'
        const previousArgs = customPrevious ? undefined : previous.opts ?? (previous.tool === 'select' ? 'rectangle' : previous.tool === 'eraser' ? 1 : undefined)
        try {
          editor.tool(customPrevious ? 'hand' : previous.tool, previousArgs)
        } catch (restoreError) {
          console.error(`恢复工具失败：${previous.id}`, restoreError)
        }
      }
      this.activeTool = previous.tool
      this.activeToolOpts = previous.opts
      this.activeToolId = previous.id
      console.error(`工具切换失败：${activeId ?? name}`, error)
      const message = error instanceof Error ? error.message : String(error)
      window.dispatchEvent(new CustomEvent('moldesign:tool-error', { detail: `工具切换失败：${message}` }))
    }
  }

  setActiveTool(id: string): void {
    this.cancelCanvasPlacement()
    this.activeToolId = id
  }

  placeOnCanvas(activeId: string, insert: (event: PointerEvent) => void): void {
    this.selectTool('hand', undefined, activeId)
    const placement = new AbortController()
    this.pendingPlacement = placement
    const area = this.ketcher.editor.render.clientArea
    area.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      this.selectTool('select', 'rectangle')
      try {
        insert(event)
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        window.dispatchEvent(new CustomEvent('moldesign:tool-error', { detail }))
      }
    }, { capture: true, signal: placement.signal })
  }

  placeAtomTarget(activeId: string, apply: (atomId: number) => void): void {
    this.placeOnCanvas(activeId, (event) => {
      const editor = this.ketcher.editor as unknown as {
        findItem: (event: PointerEvent, maps: string[]) => { map?: string; id?: number } | null
      }
      const item = editor.findItem(event, ['atoms'])
      if (item?.map === 'atoms' && typeof item.id === 'number') apply(item.id)
    })
  }

  private cancelCanvasPlacement(): void {
    this.pendingPlacement?.abort()
    this.pendingPlacement = undefined
  }

  currentTool(): string {
    return this.activeTool
  }

  currentToolId(): string {
    return this.activeToolId
  }

  currentToolState(): { tool: MolToolName; opts: unknown; activeToolId: string } {
    if (this.pendingPlacement) return { tool: 'select', opts: 'rectangle', activeToolId: 'select:rectangle' }
    return { tool: this.activeTool as MolToolName, opts: this.activeToolOpts, activeToolId: this.activeToolId }
  }

  clickCommand(testId: string): void {
    const button = this.container.querySelector(`[data-testid="${testId}"]`)
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error(`编辑器命令不可用：${testId}`)
    }
    button.click()
  }

  getKet(): Promise<string> {
    return this.ketcher.getKet()
  }

  setMolecule(ket: string): Promise<void> {
    return this.ketcher.setMolecule(ket)
  }

  onChange(callback: () => void): () => void {
    const subscription = this.ketcher.editor.subscribe('change', callback)
    return () => this.ketcher.editor.unsubscribe('change', subscription)
  }

  structureUndoDepth(): number {
    const editor = this.ketcher.editor as unknown as { historyPtr?: number }
    return typeof editor.historyPtr === 'number' ? editor.historyPtr : 0
  }

  structureRedoDepth(): number {
    const editor = this.ketcher.editor as unknown as { historyPtr?: number; historyStack?: unknown[] }
    return Array.isArray(editor.historyStack) && typeof editor.historyPtr === 'number' ? editor.historyStack.length - editor.historyPtr : 0
  }

  getOptions(): KetcherOptions {
    return { ...this.ketcher.editor.options() }
  }

  applyOptions(patch: Partial<KetcherOptions>): void {
    applyEditorOptions(this.ketcher, patch, this.container)
    // 设置刷新可能重建渲染选项；把本实例的拖选轮廓样式补回去。
    this.applySelectionLassoStyle()
  }

  zoomIn(): void {
    this.ketcher.editor.zoom(this.ketcher.editor.zoom() + 0.1)
    this.ketcher.editor.focusCliparea()
  }

  zoomOut(): void {
    this.ketcher.editor.zoom(Math.max(0.1, this.ketcher.editor.zoom() - 0.1))
    this.ketcher.editor.focusCliparea()
  }

  zoomReset(): void {
    this.ketcher.editor.zoom(BASE_ZOOM)
    this.ketcher.editor.focusCliparea()
  }

  getZoom(): number {
    return this.ketcher.editor.zoom()
  }

  zoomToFit(): void {
    const atoms = [...this.ketcher.editor.struct().atoms.values()]
    const bounds = calculateStructBounds(atoms.map((atom) => atom.pp))
    if (!bounds) {
      this.zoomReset()
      return
    }
    // 用渲染器的 clientArea 量可用尺寸：DOM 查询可能命中隐藏标签页（clientWidth=0），
    // 会让全览直接缩到下限 0.2。
    const clientRect = this.ketcher.editor.render.clientArea.getBoundingClientRect()
    const width = clientRect.width || 800
    const height = clientRect.height || 600
    const scale = this.ketcher.editor.render.options.microModeScale || 40
    const structureWidth = Math.max(1, bounds.maxX - bounds.minX + 2) * scale
    const structureHeight = Math.max(1, bounds.maxY - bounds.minY + 2) * scale
    const fitZoom = Math.min(width / structureWidth, height / structureHeight)
    // 全览 = 回中心 + 尽量 100%：放得下就保持 BASE_ZOOM，放不下才缩小（下限 0.2）
    const zoom = Math.max(0.2, Math.min(BASE_ZOOM, fitZoom))
    this.ketcher.editor.zoom(zoom)
    this.ketcher.editor.centerStruct()
  }

  centerView(): void {
    this.ketcher.editor.centerStruct()
  }

  selection(): EntityRef {
    const selection = this.ketcher.editor.selection() as EntityRef | null
    return selection ?? {}
  }

  setHighlight(target: EntityRef, color: string | null): void {
    const atoms = new Set(target.atoms)
    const bonds = new Set(target.bonds)
    if (!atoms.size && !bonds.size) return
    // A previous stroke may cover more than this selection. Keep the rest of it.
    this.visualHighlights = this.visualHighlights.flatMap((item) => {
      if (item.kind === 'ring') return [item]
      const remainingAtoms = item.atoms?.filter(id => !atoms.has(id))
      const remainingBonds = item.bonds?.filter(id => !bonds.has(id))
      if (!remainingAtoms?.length && !remainingBonds?.length) return []
      return [{ ...item, atoms: remainingAtoms?.length ? remainingAtoms : undefined, bonds: remainingBonds?.length ? remainingBonds : undefined }]
    })
    if (color) this.visualHighlights.push({
      atoms: atoms.size ? [...atoms] : undefined,
      bonds: bonds.size ? [...bonds] : undefined,
      color, kind: 'glow',
    })
    this.applyVisualStyles()
  }

  fillRing(target: EntityRef, color: string | null): void {
    if (!target.atoms || target.atoms.length < 3) {
      throw new Error('请先选择环上的原子。')
    }
    // Compare membership independently of starting point and traversal direction.
    // Keep the original perimeter order for the polygon, even in old layered files.
    const members = new Set(target.atoms)
    this.visualHighlights = this.visualHighlights.filter(item =>
      item.kind !== 'ring' || item.atoms?.length !== members.size || !item.atoms.every(id => members.has(id)))
    if (color) this.visualHighlights.push({ ...target, color, kind: 'ring' })
    this.applyVisualStyles()
  }

  getHighlights(): HighlightData[] {
    return this.visualHighlights.map((highlight) => ({
      atoms: highlight.atoms ? [...highlight.atoms] : undefined,
      bonds: highlight.bonds ? [...highlight.bonds] : undefined,
      color: highlight.color,
      kind: highlight.kind,
    }))
  }

  setHighlights(highlights: HighlightData[]): void {
    this.visualHighlights = highlights.map((highlight) => ({
      atoms: highlight.atoms ? [...highlight.atoms] : undefined,
      bonds: highlight.bonds ? [...highlight.bonds] : undefined,
      color: highlight.color,
      kind: highlight.kind,
    }))
    this.applyVisualStyles()
  }

  ringSelection(): EntityRef {
    const selection = this.selection()
    const struct = this.ketcher.editor.struct()
    const atomsInSelection = new Set(selection.atoms)
    const bondsInSelection = new Set(selection.bonds)
    // Use the rendered ring boundaries, not a walk around the outside of fused rings.
    // A selected shared vertex alone is ambiguous. Prefer the most selected ring.
    let best: { atoms: number[]; bonds: number[]; score: number } | undefined
    for (const loop of struct.loops?.values() ?? []) {
      if (loop.hbs.length < 3 || loop.hbs.length > 64) continue
      const edges = loop.hbs.flatMap(id => struct.halfBonds.get(id) ?? [])
      if (edges.length !== loop.hbs.length) continue
      const score = edges.reduce((count, edge) =>
        count + Number(atomsInSelection.has(edge.begin)) + Number(bondsInSelection.has(edge.bid)), 0)
      if (!score || (best && (score < best.score || (score === best.score && edges.length >= best.atoms.length)))) continue
      const atoms = edges.map(edge => edge.begin)
      if (new Set(atoms).size === atoms.length) best = { atoms, bonds: edges.map(edge => edge.bid), score }
    }
    if (best) return { atoms: best.atoms, bonds: best.bonds }
    // Imported or not-yet-rendered structures may not have a loop table.
    const selectedBond = !selection.atoms?.length ? selection.bonds?.[0] : undefined
    const start = selection.atoms?.[0] ?? (selectedBond === undefined ? undefined : struct.bonds.get(selectedBond)?.begin)
    if (start === undefined) {
      throw new Error('请先选择一个环上的原子。')
    }
    const bonds = [...struct.bonds.entries()]
    const adjacency = new Map<number, Array<{ to: number; bond: number }>>()
    for (const [id, bond] of bonds) {
      adjacency.set(bond.begin, [...(adjacency.get(bond.begin) ?? []), { to: bond.end, bond: id }])
      adjacency.set(bond.end, [...(adjacency.get(bond.end) ?? []), { to: bond.begin, bond: id }])
    }
    // 限长 + 全局 visited + 步数上限：稠环/网格状大结构下朴素 DFS 可能指数爆炸。
    const MAX_RING_ATOMS = 64
    const MAX_STEPS = 20_000
    const visited = new Set<number>([start])
    let steps = 0
    const visit = (
      atom: number,
      atoms: number[],
      bondIds: number[],
    ): EntityRef | null => {
      for (const edge of adjacency.get(atom) ?? []) {
        if (atom === start && selectedBond !== undefined && edge.bond !== selectedBond) continue
        steps += 1
        if (steps > MAX_STEPS) return null
        if (edge.to === start && atoms.length >= 3) {
          return { atoms, bonds: [...bondIds, edge.bond] }
        }
        if (visited.has(edge.to) || atoms.length >= MAX_RING_ATOMS) continue
        visited.add(edge.to)
        const result = visit(edge.to, [...atoms, edge.to], [...bondIds, edge.bond])
        if (result) return result
        visited.delete(edge.to)
      }
      return null
    }
    const result = visit(start, [start], [])
    if (result) return result
    throw new Error('所选原子不在可识别的环上，请重新选择。')
  }

  /** 只挂本编辑器实例的 render；记录 selectionRectangle／selectionPolygon 返回的当前手势图形。 */
  private installSelectionHooks(): void {
    const render = (this.ketcher.editor as unknown as { render?: SelectionRenderHook }).render
    if (!render) return
    if (render !== this.hookedRender) {
      this.restoreSelectionHooks()
      this.hookedRender = render
      const selectionRectangle = render.selectionRectangle
      if (typeof selectionRectangle === 'function') {
        this.hookedRectangle = selectionRectangle
        render.selectionRectangle = (...args) => {
          const shape = selectionRectangle.apply(render, args)
          this.recordSelectionShape(shape)
          return shape
        }
      }
      const selectionPolygon = render.selectionPolygon
      if (typeof selectionPolygon === 'function') {
        this.hookedPolygon = selectionPolygon
        render.selectionPolygon = (...args) => {
          const shape = selectionPolygon.apply(render, args)
          this.recordSelectionShape(shape)
          return shape
        }
      }
    }
    this.applySelectionLassoStyle()
  }

  private restoreSelectionHooks(): void {
    const render = this.hookedRender
    if (!render) return
    if (this.hookedRectangle) render.selectionRectangle = this.hookedRectangle
    if (this.hookedPolygon) render.selectionPolygon = this.hookedPolygon
    this.hookedRectangle = undefined
    this.hookedPolygon = undefined
    this.hookedRender = undefined
  }

  /** Raphael 的 attr 只接受命名虚线；5/4 这类图案直接写到当前手势返回的图形上。 */
  private recordSelectionShape(shape: unknown): void {
    if (!isRemovableShape(shape)) {
      this.selectionShape = null
      return
    }
    this.selectionShape = shape
    shape.node?.style?.setProperty('stroke-dasharray', '5 4')
  }

  /**
   * 拖选临时轮廓由引擎按本实例的 lassoStyle 创建：灰虚线边、半透明品牌红填充。
   * 只改这个编辑器的渲染选项，命中算法、正式选区和其他图形都不受影响。
   */
  private applySelectionLassoStyle(): void {
    const options = this.hookedRender?.options
    if (!options) return
    options.lassoStyle = {
      ...(options.lassoStyle as Record<string, unknown> | undefined),
      stroke: '#8b9096',
      'stroke-width': '1.25',
      'stroke-dasharray': '5 4',
      fill: '#ae0b2a',
      'fill-opacity': '0.14',
      class: 'mold-selection-outline',
    }
  }

  private liveStyledAtomIds = new Set<number>()
  private readonly originalLabelStyles = new WeakMap<SVGElement, {
    fontFamily: string
    textDecoration: string
    fill: string
    fontWeight: string
    fontStyle: string
    fontSize: string
    html: string
    transform: string | null
  }>()

  private maskedCarbonLabels = new WeakMap<SVGElement, string>()

  private applyImplicitCarbonMask(container: HTMLElement, render = this.ketcher.editor.render): Set<number> {
    const hidden = new Set<number>()
    for (const [id, entry] of render.ctab?.atoms ?? []) {
      const atom = entry.a as unknown as {
        label?: string
        charge?: number | null
        radical?: number
        isotope?: number | null
        alias?: string | null
        neighbors?: number[]
        bonds?: unknown[] | { size?: number }
      }
      const degree = atom.neighbors?.length ?? (Array.isArray(atom.bonds) ? atom.bonds.length : atom.bonds?.size ?? 0)
      // 端基、同位素和显式别名碳本来就有可见元素文字；只有真正的骨架拐点才隐藏 C。
      const explicitCarbon = (atom.isotope ?? 0) > 0 || Boolean(atom.alias) || degree < 2
      const hide = atom.label === 'C' && !explicitCarbon &&
        ((atom.charge ?? 0) !== 0 || (atom.radical ?? 0) !== 0)
      if (hide) hidden.add(id)
      for (const path of entry.visel?.paths ?? []) {
        const node = path.node
        if (!(node instanceof SVGElement) || node.localName !== 'text' || node.textContent?.trim() !== 'C') continue
        if (hide) {
          if (!this.maskedCarbonLabels.has(node)) {
            this.maskedCarbonLabels.set(node, node.style.opacity)
            node.style.opacity = '0'
            node.dataset.moldImplicitCarbon = '1'
          }
        } else if (this.maskedCarbonLabels.has(node)) {
          node.style.opacity = this.maskedCarbonLabels.get(node) ?? ''
          delete node.dataset.moldImplicitCarbon
          this.maskedCarbonLabels.delete(node)
        }
      }
    }
    // 某些渲染阶段会替换 SVG 节点；清掉已脱离文档的隐藏标记。
    container.querySelectorAll<SVGElement>('[data-mold-implicit-carbon]').forEach((node) => {
      if (!node.isConnected) this.maskedCarbonLabels.delete(node)
    })
    return hidden
  }

  private screenCenterToSvg(element: Element, svg: SVGSVGElement): SVGPoint | null {
    const matrix = svg.getScreenCTM()?.inverse()
    if (!matrix) return null
    const rect = element.getBoundingClientRect()
    const point = svg.createSVGPoint()
    point.x = rect.left + rect.width / 2
    point.y = rect.top + rect.height / 2
    return point.matrixTransform(matrix)
  }

  private originalBondPaths = new WeakMap<SVGPathElement, string>()

  /** 只给实际停在标签边缘的笔画沿自身方向补一小段，保持多重键间距和楔键短线。 */
  private bondSubpathExtension(subpath: string, center: DOMPoint): string | null {
    const numbers = subpath.match(/-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi)
    if (!numbers || numbers.length < 4) return null
    const start = { x: Number(numbers[0]), y: Number(numbers[1]) }
    const end = { x: Number(numbers[numbers.length - 2]), y: Number(numbers[numbers.length - 1]) }
    const dx = end.x - start.x
    const dy = end.y - start.y
    const length2 = dx * dx + dy * dy
    if (length2 === 0) return null
    const startDistance = Math.hypot(start.x - center.x, start.y - center.y)
    const endDistance = Math.hypot(end.x - center.x, end.y - center.y)
    const t = ((center.x - start.x) * dx + (center.y - start.y) * dy) / length2
    const target = { x: start.x + dx * t, y: start.y + dy * t }
    const rest = subpath.replace(/^M[^A-Za-z]*/i, '')
    if (startDistance <= endDistance && t < -0.01 && rest) {
      return `M${target.x},${target.y}L${start.x},${start.y}${rest}`
    }
    if (endDistance < startDistance && t > 1.01) {
      return `${subpath} L${target.x},${target.y}`
    }
    return null
  }

  private extendMaskedBondPaths(container: HTMLElement, hidden: Set<number>): void {
    // 先还原上一轮扩展，避免多次重绘把折线越接越长。
    container.querySelectorAll<SVGPathElement>('[data-bondid]').forEach((path) => {
      const original = this.originalBondPaths.get(path)
      if (original !== undefined) {
        path.setAttribute('d', original)
        this.originalBondPaths.delete(path)
      }
    })
    const canvases = new Set<SVGSVGElement>()
    for (const id of hidden) {
      const atoms = [...container.querySelectorAll(`[data-atom-id="${id}"]`)]
        .filter((atom): atom is SVGElement => atom instanceof SVGElement && (atom.getBoundingClientRect().width > 0 || atom.getBoundingClientRect().height > 0))
      for (const atom of atoms) {
        if (atom.ownerSVGElement) canvases.add(atom.ownerSVGElement)
      }
    }
    for (const svg of canvases) {
      for (const bond of svg.querySelectorAll<SVGPathElement>('[data-bondid]')) {
        const from = Number(bond.getAttribute('data-fromatomid'))
        const to = Number(bond.getAttribute('data-toatomid'))
        const atomIds = [from, to].filter((id) => hidden.has(id))
        if (atomIds.length === 0) continue
        if (!(bond instanceof SVGPathElement) || typeof bond.getTotalLength !== 'function') continue
        if (Number(bond.getAttribute('data-bondstereo') ?? 0) !== 0) continue
        const matrix = bond.getScreenCTM()?.inverse()
        if (!matrix) continue
        const original = bond.getAttribute('d') ?? ''
        const subpaths = original.match(/M[^M]*/gi) ?? [original]
        const centers: DOMPoint[] = []
        for (const id of atomIds) {
          const atom = [...svg.querySelectorAll(`[data-atom-id="${id}"]`)]
            .find((candidate) => candidate instanceof SVGElement && (candidate.getBoundingClientRect().width > 0 || candidate.getBoundingClientRect().height > 0))
          if (!(atom instanceof SVGElement)) continue
          const rect = atom.getBoundingClientRect()
          centers.push(new DOMPoint(rect.left + rect.width / 2, rect.top + rect.height / 2).matrixTransform(matrix))
        }
        if (centers.length === 0) continue
        const next = subpaths.map((subpath) => {
          let extended = subpath
          for (const center of centers) extended = this.bondSubpathExtension(extended, center) ?? extended
          return extended
        }).join(' ')
        if (next !== original) {
          this.originalBondPaths.set(bond, original)
          bond.setAttribute('d', next)
        }
      }
    }
  }

  /** 用不带电荷/自由基的显示副本取 Ketcher 原生立体键路径；不 rescale 以保持同一模型坐标。 */
  private restoreNativeStereoBondPaths(hidden: Set<number>, render = this.ketcher.editor.render): void {
    if (hidden.size === 0 || !render.ctab) return
    const targets = [...render.ctab.bonds.entries()].filter(([, item]) => {
      const bond = item.b
      return bond.stereo && (hidden.has(bond.begin) || hidden.has(bond.end))
    })
    if (targets.length === 0) return

    const source = render.ctab.molecule
    const atoms = new Map<number, number>()
    const bonds = new Map<number, number>()
    const geometry = source.clone(undefined, undefined, false, atoms, undefined, undefined, undefined, undefined, undefined, bonds)
    for (const originalId of hidden) {
      const mapped = atoms.get(originalId)
      if (mapped === undefined) continue
      const atom = geometry.atoms.get(mapped)
      if (!atom) continue
      atom.charge = null
      atom.radical = 0
      geometry.calcImplicitHydrogen(mapped)
    }

    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:800px;pointer-events:none;'
    document.body.appendChild(host)
    let scratch: typeof render | undefined
    try {
      const RenderClass = render.constructor as new (element: HTMLElement, opts: typeof render.userOptions) => typeof render
      const options = { ...render.userOptions, needCache: false, cachePrefix: crypto.randomUUID() }
      scratch = new RenderClass(host, options)
      Object.assign(scratch.options, render.options, { autoScale: false, downScale: false, needCache: false })
      scratch.setMolecule(geometry)
      for (const [id, live] of targets) {
        const mapped = bonds.get(id)
        if (mapped === undefined) continue
        const reference = scratch.ctab.bonds.get(mapped)
        if (!reference || reference.b.begin !== atoms.get(live.b.begin) ||
          reference.b.end !== atoms.get(live.b.end) || reference.b.stereo !== live.b.stereo) continue
        const pathOf = (item: typeof live) => item.visel.paths.map(path => path.node)
          .find((node): node is SVGPathElement => node instanceof SVGPathElement && node.getAttribute('data-testid') === 'bond')
        const d = pathOf(reference)?.getAttribute('d')
        if (d) pathOf(live)?.setAttribute('d', d)
      }
    } finally {
      scratch?.unobserveCanvasResize()
      scratch?.paper.remove()
      host.remove()
    }
  }



  private applyAtomMarks(container: HTMLElement, map: ColorOverrideMap, render: Ketcher['editor']['render'], charges: boolean): void {
    const labels = map.atomLabels ?? {}
    const entries = Object.entries(labels).filter(([, style]) => style.chargeCircle || style.lonePair)
    const desired = new Set(entries.flatMap(([id, style]) => [
      ...(style.chargeCircle && render.options.showCharge !== false && render.ctab?.atoms.get(Number(id))?.a.charge ? [`charge:${id}`] : []),
      ...(style.lonePair ? [`lone:${id}:0`, `lone:${id}:1`] : []),
    ]))
    container.querySelectorAll<SVGElement>('.mold-atom-mark').forEach((node) => {
      if (!desired.has(node.dataset.markKey ?? '')) node.remove()
    })
    if (entries.length === 0) return
    for (const [rawId, style] of entries) {
      const atom = container.querySelector(`[data-atom-id="${rawId}"]`)
      const svg = atom instanceof SVGElement ? atom.ownerSVGElement : null
      if (!atom || !svg) continue
      const entry = render.ctab?.atoms?.get(Number(rawId))
      const sign = entry?.visel?.paths
        ?.map((path) => path.node)
        .find((node): node is SVGElement => node instanceof SVGElement && node.localName === 'text' && /^[+\-−–]$/.test(node.textContent?.trim() ?? ''))
      const anchor = sign ?? atom
      const center = this.screenCenterToSvg(anchor, svg)
      if (!center) continue
      const color = getComputedStyle(anchor).fill || '#263746'
      if (charges && style.chargeCircle && sign) {
        const key = `charge:${rawId}`
        let circle = container.querySelector<SVGCircleElement>(`.mold-charge-circle[data-mark-key="${key}"]`)
        if (!circle) {
          circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
          circle.setAttribute('class', 'mold-atom-mark mold-charge-circle')
          circle.dataset.markKey = key
          circle.setAttribute('fill', 'none')
          circle.setAttribute('stroke-width', '1')
          circle.setAttribute('pointer-events', 'none')
          svg.appendChild(circle)
        }
        const radius = Number(sign.dataset.chargeRadius) || 5.2
        circle.setAttribute('cx', center.x.toString())
        circle.setAttribute('cy', center.y.toString())
        circle.setAttribute('r', String(radius))
        circle.setAttribute('stroke-width', String(radius * 0.175))
        circle.setAttribute('stroke', color)
      }
      if (!charges && style.lonePair) {
        for (const index of [0, 1]) {
          const key = `lone:${rawId}:${index}`
          let dot = container.querySelector<SVGCircleElement>(`.mold-lone-pair[data-mark-key="${key}"]`)
          if (!dot) {
            dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
            dot.setAttribute('class', 'mold-atom-mark mold-lone-pair')
            dot.dataset.markKey = key
            dot.setAttribute('r', '1.25')
            dot.setAttribute('fill', color)
            dot.setAttribute('pointer-events', 'none')
            svg.appendChild(dot)
          }
          dot.setAttribute('fill', color)
        }
      }
    }
  }

  private applyColorOverridesNow(container: HTMLElement, map: ColorOverrideMap, render = this.ketcher.editor.render,
    settings = this.ketcher.editor.render.userOptions as KetcherOptions): void {
    const hidden = this.applyImplicitCarbonMask(container, render)
    // The element, implicit hydrogens, subscripts and charge are sibling SVG text nodes.
    // The renderer records all of them on their owning atom's visual object.
    const labelIds = new Set([...Object.keys(map.atomLabels ?? {}), ...Object.keys(map.atoms)].map(Number))
    const affected = container === this.container ? new Set([...this.liveStyledAtomIds, ...labelIds]) : labelIds
    if (container === this.container) this.liveStyledAtomIds = labelIds
    const labelNodes = new Map<number, SVGElement[]>()
    for (const id of affected) {
      const atom = render.ctab?.atoms?.get(id)
      if (!atom) continue
      const nodes = atom.visel.paths.map((path) => path.node).filter((node): node is SVGElement => node instanceof SVGElement && node.localName === 'text')
      labelNodes.set(id, nodes)
      // 还原上一轮标签样式与拆分的 tspan，再让原子本体颜色生效；最后叠加字符范围样式。
      for (const node of nodes) {
        const previous = this.originalLabelStyles.get(node)
        if (!previous) continue
        node.innerHTML = previous.html
        node.style.fontFamily = previous.fontFamily
        node.style.textDecoration = previous.textDecoration
        node.style.fill = previous.fill
        node.style.fontWeight = previous.fontWeight
        node.style.fontStyle = previous.fontStyle
        node.style.fontSize = previous.fontSize
        if (previous.transform === null) node.removeAttribute('transform')
        else node.setAttribute('transform', previous.transform)
        this.originalLabelStyles.delete(node)
      }
    }
    const atoms = container.querySelectorAll<SVGElement>('[data-atom-id]')
    atoms.forEach((element) => {
      const index = Number(element.getAttribute('data-atom-id'))
      const color = map.atoms[index] ?? ''
      element.style.color = color
      element.style.fill = color
      element.querySelectorAll<SVGElement>('text, tspan, path, rect, circle, ellipse').forEach((part) => {
        part.style.fill = color
        if (part.localName !== 'tspan' && part.localName !== 'text') part.style.stroke = color
      })
    })
    const bonds = container.querySelectorAll<SVGElement>('[data-bondid]')
    bonds.forEach((element) => {
      const index = Number(element.getAttribute('data-bondid'))
      const color = map.bonds[index] ?? ''
      const width = map.bondWidths?.[index]
      element.style.stroke = color
      element.style.strokeWidth = width ? String(width) : ''
      if (element.localName === 'path' && element.getAttribute('fill') !== 'none') element.style.fill = color
      element.querySelectorAll<SVGElement>('path, line, polyline, polygon').forEach((part) => {
        part.style.stroke = color
        part.style.strokeWidth = width ? String(width) : ''
        if (color && getComputedStyle(part).fill !== 'none') part.style.fill = color
        else if (!color) part.style.fill = ''
      })
    })
    for (const [id, nodes] of labelNodes) {
      const label = map.atomLabels?.[id]
      const style = map.atoms[id] ? { ...label, color: map.atoms[id] } : label
      if (!style || nodes.length === 0 || !(style.runs?.length || style.fontFamily || style.color || style.underline)) continue
      for (const node of nodes) {
        this.originalLabelStyles.set(node, {
          fontFamily: node.style.fontFamily,
          textDecoration: node.style.textDecoration,
          fill: node.style.fill,
          fontWeight: node.style.fontWeight,
          fontStyle: node.style.fontStyle,
          fontSize: node.style.fontSize,
          html: node.innerHTML,
          transform: node.getAttribute('transform'),
        })
      }
      this.applyAtomLabelRuns(nodes, style)
      this.fitTerminalLabel(nodes)
    }
    if (container === this.container || render !== this.ketcher.editor.render) {
      this.applyAtomMarks(container, map, render, false)
      layoutCharges(container, render, map, hidden, settings)
    }
    this.applyAtomMarks(container, map, render, true)
    this.extendMaskedBondPaths(container, hidden)
    this.restoreNativeStereoBondPaths(hidden, render)
  }

  /** 端基放大 H 时，按实际字形宽度把 H 和下标推离 C，C 与键的连接点保持不动。 */
  private fitTerminalLabel(nodes: SVGElement[]): void {
    const main = nodes.find((node) => node.hasAttribute('data-atom-id'))
    if (!main || canonicalLabelText(main.textContent ?? '').length !== 1) return
    const texts = nodes.filter((node) => node !== main && (node.textContent ?? '').trim().length > 0)
    const hydrogen = texts.find((node) => canonicalLabelText(node.textContent ?? '') === 'H')
    if (!hydrogen) return
    const count = texts.find((node) => /^\d+$/.test(canonicalLabelText(node.textContent ?? '')))
    const rect = (node: SVGElement) => node.getBoundingClientRect()
    const mainRect = rect(main)
    const gap = Math.max(1, mainRect.width * 0.04)
    const shift = (node: SVGElement, deltaScreen: number) => {
      if (Math.abs(deltaScreen) < 0.05) return
      const scale = (node as SVGGraphicsElement).getScreenCTM()?.a ?? 1
      const delta = deltaScreen / scale
      const transform = node.getAttribute('transform')
      const matrix = transform?.match(/^matrix\(([^)]+)\)$/)
      if (!matrix) {
        node.setAttribute('transform', `matrix(1,0,0,1,${delta},0)`)
        return
      }
      const values = matrix[1].split(',').map((value) => Number.parseFloat(value.trim()))
      if (values.length !== 6 || values.some((value) => Number.isNaN(value))) return
      values[4] += delta
      node.setAttribute('transform', `matrix(${values.join(',')})`)
    }
    const hRect = rect(hydrogen)
    // 用原子锚点（C 的字形中心，始终等于原子投影点）判方向；不能用已被放大后的 C 左边界。
    const leftSide = hRect.left + hRect.width / 2 < (mainRect.left + mainRect.right) / 2
    if (leftSide) {
      let boundary = mainRect.left - gap
      if (count) {
        const countRect = rect(count)
        shift(count, boundary - countRect.right)
        boundary = rect(count).left - gap
      }
      shift(hydrogen, boundary - rect(hydrogen).right)
      return
    }
    let boundary = mainRect.right + gap
    shift(hydrogen, boundary - rect(hydrogen).left)
    boundary = rect(hydrogen).right + gap
    if (count) {
      const countRect = rect(count)
      shift(count, boundary - countRect.left)
    }
  }

  /** 把字符范围样式落到该原子由引擎拆出的多个 SVG text 节点；整段一致时直接改节点，混合时拆成 tspan。 */
  private applyAtomLabelRuns(nodes: SVGElement[], style: AtomLabelStyle): void {
    const texts = nodes.map((node) => canonicalLabelText(node.textContent ?? ''))
    let offset = 0
    nodes.forEach((node, index) => {
      const text = texts[index]
      const start = offset
      offset += text.length
      if (text.length === 0) return
      const resolved = [...text].map((_, charIndex) => resolveAtomLabelChar(style, start + charIndex))
      if (resolved.every((run) => atomLabelRunKey(run) === atomLabelRunKey(resolved[0]))) {
        const base = Number(node.querySelector('tspan')?.getAttribute('dy') ?? 0)
        applyAtomLabelRunToElement(node, resolved[0], undefined, base)
        return
      }
      const document = node.ownerDocument
      const base = Number(node.querySelector('tspan')?.getAttribute('dy') ?? 0)
      node.textContent = ''
      let previous = 0
      ;[...text].forEach((char, charIndex) => {
        const tspan = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
        tspan.textContent = char
        // tspan 的 dy 相对前一段累加；逐段写成“目标基线 - 上一段目标”，避免上下标带着后续字符一起位移。
        const target = base + atomLabelBaselineShift(resolved[charIndex])
        applyAtomLabelRunToElement(tspan, resolved[charIndex], target - previous)
        previous = target
        node.append(tspan)
      })
    })
  }

  applyColorOverrides(map: ColorOverrideMap): void {
    this.overrides = map
    cancelAnimationFrame(this.colorFrame)
    this.colorFrame = requestAnimationFrame(() => {
      this.colorFrame = requestAnimationFrame(() => {
        this.applyColorOverridesNow(this.container, map)
        this.applyVisualStyles()
      })
    })
  }

  private applyVisualStyles(container: HTMLElement = this.container, highlights: HighlightData[] = this.visualHighlights): void {
    const canvases = [...container.querySelectorAll<SVGSVGElement>('[data-testid="ketcher-canvas"] svg')]
    for (const canvas of canvases) {
      canvas.querySelectorAll('.mold-visual-glow, .mold-ring-fill').forEach((node) => node.remove())
      const pointFor = (element: Element): DOMPoint => {
        const rect = element.getBoundingClientRect()
        const point = canvas.createSVGPoint()
        point.x = rect.left + rect.width / 2
        point.y = rect.top + rect.height / 2
        const matrix = canvas.getScreenCTM()?.inverse()
        if (!matrix) throw new Error('无法计算颜色辅助层坐标')
        return point.matrixTransform(matrix)
      }
      // Draw the fill under every highlight, independent of application order.
      const firstStructure = canvas.querySelector('[data-atom-id], [data-bondid]')
      for (const highlight of [...highlights.filter(item => item.kind === 'ring'), ...highlights.filter(item => item.kind !== 'ring')]) {
        if (highlight.kind === 'ring') {
          const points = (highlight.atoms ?? []).map((id) => {
            const atom = canvas.querySelector(`[data-atom-id="${id}"]`)
            return atom ? pointFor(atom) : null
          }).filter((point): point is DOMPoint => point !== null)
          if (points.length < 3) continue
          const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon')
          polygon.setAttribute('class', 'mold-ring-fill')
          polygon.setAttribute('points', points.map((point) => `${point.x},${point.y}`).join(' '))
          polygon.setAttribute('fill', highlight.color)
          polygon.setAttribute('fill-opacity', highlight.color.toUpperCase() === '#FFFFFF' ? '1' : '0.32')
          polygon.setAttribute('stroke', highlight.color)
          polygon.setAttribute('stroke-opacity', '0.65')
          polygon.setAttribute('pointer-events', 'none')
          canvas.insertBefore(polygon, firstStructure)
          continue
        }
        for (const bondId of highlight.bonds ?? []) {
          const bond = canvas.querySelector(`[data-bondid="${bondId}"]`)
          if (!(bond instanceof SVGElement)) continue
          const glow = bond.cloneNode(true) as SVGElement
          glow.style.removeProperty('stroke')
          glow.style.removeProperty('stroke-width')
          glow.style.removeProperty('fill')
          glow.setAttribute('class', 'mold-visual-glow')
          glow.setAttribute('fill', 'none')
          glow.setAttribute('stroke', highlight.color)
          glow.setAttribute('stroke-width', '9')
          glow.setAttribute('stroke-opacity', '0.38')
          glow.setAttribute('pointer-events', 'none')
          glow.style.filter = `drop-shadow(0 0 3px ${highlight.color})`
          for (const attribute of [...glow.attributes]) {
            if (attribute.name.startsWith('data-')) glow.removeAttribute(attribute.name)
          }
          bond.parentNode?.insertBefore(glow, bond)
        }
        for (const atomId of highlight.atoms ?? []) {
          const atom = canvas.querySelector(`[data-atom-id="${atomId}"]`)
          if (!atom) continue
          const center = pointFor(atom)
          const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
          circle.setAttribute('class', 'mold-visual-glow')
          circle.setAttribute('cx', center.x.toString())
          circle.setAttribute('cy', center.y.toString())
          circle.setAttribute('r', '12')
          circle.setAttribute('fill', highlight.color)
          circle.setAttribute('fill-opacity', '0.2')
          circle.setAttribute('stroke', highlight.color)
          circle.setAttribute('stroke-opacity', '0.65')
          circle.setAttribute('pointer-events', 'none')
          circle.style.filter = `drop-shadow(0 0 4px ${highlight.color})`
          atom.parentNode?.insertBefore(circle, atom)
        }
      }
    }
  }

  async captureCanvasSvg(ket: string, presentation: { overrides: ColorOverrideMap; highlights: HighlightData[]; brackets: import('../services/document/graphics').BracketObject[]; plates?: PlateObject[]; equipment?: EquipmentObject[] }, previewStyle?: KetcherOptions): Promise<string> {
    const struct = new KetSerializer().deserialize(ket)
    const host = document.createElement('div')
    host.dataset.testid = 'ketcher-canvas'
    host.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:800px;pointer-events:none;'
    document.body.appendChild(host)
    let styledRender: typeof this.ketcher.editor.render | undefined
    try {
      const merged = {
        ...this.ketcher.editor.options(),
        ...previewStyle,
        zoom: EXPORT_REFERENCE_ZOOM,
        // Use Ketcher's static viewBox path. Interactive mode paints draggable
        // scrollbars into the SVG when model coordinates exceed the staging area.
        // Keep unit scale here. The measured artwork determines the final viewBox.
        autoScale: true,
        rescaleAmount: 1,
        cachePrefix: `offscreen-${crypto.randomUUID()}`,
        needCache: false,
      }
      const converted = convertRenderOptions(merged)
      const options = {
        ...converted,
        lineWidth: converted.bondThicknessInPx,
        lineattr: { ...converted.lineattr, 'stroke-width': converted.bondThicknessInPx },
      }
      const nominalFont = markNominalFont(host, options)
      const needsStyledRender = Object.keys(presentation.overrides.atomLabels ?? {}).length > 0 ||
        Object.keys(presentation.overrides.atoms).length > 0 ||
        [...struct.atoms.values()].some((atom) => (atom.charge ?? 0) !== 0 || (atom.radical ?? 0) !== 0)
      if (needsStyledRender) {
        // Keep access to the rendered atom groups so implicit H and charge follow the label.
        const prepared = RenderStruct.prepareStruct(struct.clone())
        prepared.initHalfBonds()
        prepared.initNeighbors()
        prepared.setImplicitHydrogen()
        prepared.markFragments()
        prepared.rescale()
        const RenderClass = this.ketcher.editor.render.constructor as new (element: HTMLElement, opts: typeof options) => typeof this.ketcher.editor.render
        styledRender = new RenderClass(host, options)
        styledRender.setMolecule(prepared)
        RenderStruct.removeSmallAttachmentPointLabelsInModal(styledRender, options)
      } else {
        RenderStruct.render(host, struct, options)
      }
      const canvas = host.querySelector<SVGSVGElement>('svg')
      if (!canvas) throw new Error('无法生成离屏 SVG 快照')
      if (nominalFont) writeNominalFontSizes(canvas)
      layoutParagraphs(host, struct.texts, options)
      this.applyColorOverridesNow(host, presentation.overrides, styledRender, previewStyle)
      this.applyVisualStyles(host, presentation.highlights)
      const scale = options.microModeScale
      const bracketColor = getComputedStyle(this.container).color
      for (const bracket of presentation.brackets) {
        const normalized = normalizeBracket(bracket)
        const topLeft = Scale.modelToCanvas(new Vec2(normalized.x1, normalized.y1), options)
        const scaleX = scale
        const scaleY = scale
        for (const path of bracketPaths(normalized)) {
          const exported = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          exported.setAttribute('class', 'bracket-path')
          exported.setAttribute('d', path)
          exported.setAttribute('transform', bracketTransform(normalized, scaleX, scaleY, topLeft))
          exported.setAttribute('fill', 'none')
          exported.setAttribute('stroke', bracketColor)
          exported.setAttribute('stroke-width', String(2.2 / scale))
          exported.setAttribute('stroke-linecap', 'round')
          exported.setAttribute('stroke-linejoin', 'round')
          canvas.appendChild(exported)
        }
      }
      for (const plate of presentation.plates ?? []) {
        const normalized = normalizePlate(plate)
        const topLeft = Scale.modelToCanvas(new Vec2(normalized.x, normalized.y), options)
        const width = normalized.width * scale
        const height = normalized.height * scale
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
        rect.setAttribute('class', 'tlc-plate')
        rect.setAttribute('x', String(topLeft.x))
        rect.setAttribute('y', String(topLeft.y))
        rect.setAttribute('width', String(width))
        rect.setAttribute('height', String(height))
        rect.setAttribute('rx', '2')
        rect.setAttribute('fill', '#fff')
        rect.setAttribute('stroke', '#5c6673')
        rect.setAttribute('stroke-width', '1.5')
        canvas.appendChild(rect)
        const appendLine = (className: string, modelY: number, color: string, dash?: string) => {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line')
          const point = Scale.modelToCanvas(new Vec2(normalized.x, modelY), options)
          line.setAttribute('class', className)
          line.setAttribute('x1', String(topLeft.x + 3))
          line.setAttribute('y1', String(point.y))
          line.setAttribute('x2', String(topLeft.x + width - 3))
          line.setAttribute('y2', String(point.y))
          line.setAttribute('stroke', color)
          line.setAttribute('stroke-width', '1')
          if (dash) line.setAttribute('stroke-dasharray', '3 3')
          canvas.appendChild(line)
        }
        appendLine('tlc-plate-front', plateFrontY(normalized), '#c2c9d2', 'dash')
        appendLine('tlc-plate-baseline', plateBaselineY(normalized), '#9aa4b2')
        const columns = plateColumns(normalized)
        for (let index = 1; index < columns; index += 1) {
          const divider = document.createElementNS('http://www.w3.org/2000/svg', 'line')
          const x = Scale.modelToCanvas(new Vec2(normalized.x + normalized.width * index / columns, normalized.y), options).x
          divider.setAttribute('class', 'tlc-lane-divider')
          divider.setAttribute('x1', String(x))
          divider.setAttribute('y1', String(topLeft.y + 2))
          divider.setAttribute('x2', String(x))
          divider.setAttribute('y2', String(topLeft.y + height - 2))
          divider.setAttribute('stroke', '#e1e5ea')
          divider.setAttribute('stroke-width', '1')
          divider.setAttribute('stroke-dasharray', '3 3')
          canvas.appendChild(divider)
        }
        for (let index = 0; index < columns; index += 1) {
          const laneLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text')
          laneLabel.setAttribute('class', 'tlc-lane-label')
          laneLabel.setAttribute('x', String(Scale.modelToCanvas(new Vec2(plateLaneCenter(normalized, index), normalized.y), options).x))
          laneLabel.setAttribute('y', String(topLeft.y + 10))
          laneLabel.setAttribute('text-anchor', 'middle')
          laneLabel.setAttribute('fill', '#8b95a3')
          laneLabel.setAttribute('font-size', '9')
          laneLabel.textContent = String(index + 1)
          canvas.appendChild(laneLabel)
        }
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'text')
        title.setAttribute('class', 'tlc-plate-label')
        title.setAttribute('x', String(topLeft.x + width / 2))
        title.setAttribute('y', String(topLeft.y - 5))
        title.setAttribute('text-anchor', 'middle')
        title.setAttribute('fill', '#8b95a3')
        title.setAttribute('font-size', '9')
        title.textContent = `TLC · ${columns}${message(columns === 1 ? 'experimental.lane' : 'experimental.lanes')}`
        canvas.appendChild(title)
        const lanes = ensurePlateLanes(normalized)
        const { nameSize, nameOffset, offsets, rfSize, rfWidth } = plateTextLayout(lanes, width / columns, height)
        for (const [laneIndex, lane] of lanes.entries()) {
          const spotX = Scale.modelToCanvas(new Vec2(plateLaneCenter(normalized, laneIndex), normalized.y), options).x
          if (lane.name) {
            const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
            label.setAttribute('class', 'tlc-lane-name')
            label.setAttribute('x', String(spotX))
            label.setAttribute('y', String(topLeft.y + height + nameOffset + nameSize))
            label.setAttribute('text-anchor', 'middle')
            label.setAttribute('font-family', 'sans-serif')
            label.setAttribute('font-size', String(nameSize))
            label.setAttribute('fill', '#202731')
            for (const line of plateNameLines(lane.name, width / columns, nameSize)) {
              const span = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
              span.setAttribute('x', String(spotX))
              span.setAttribute('dy', label.childElementCount ? String(nameSize + 2) : '0')
              span.textContent = line
              label.appendChild(span)
            }
            canvas.appendChild(label)
          }
          for (const spot of lane.spots) {
            const spotY = Scale.modelToCanvas(new Vec2(normalized.x, plateSpotY(normalized, spot.rf)), options).y
            const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
            circle.setAttribute('class', 'tlc-spot')
            circle.setAttribute('cx', String(spotX))
            circle.setAttribute('cy', String(spotY))
            circle.setAttribute('r', '3.5')
            circle.setAttribute('fill', '#111')
            canvas.appendChild(circle)
            const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
            label.setAttribute('class', 'tlc-spot-rf')
            label.setAttribute('x', String(spotX))
            label.setAttribute('text-anchor', 'middle')
            label.setAttribute('y', String(spotY + offsets.get(spot.id)!))
            if (rfWidth !== undefined) {
              label.setAttribute('textLength', String(rfWidth))
              label.setAttribute('lengthAdjust', 'spacingAndGlyphs')
            }
            label.setAttribute('fill', '#4b5563')
            label.setAttribute('font-size', String(rfSize))
            label.setAttribute('font-family', 'sans-serif')
            label.textContent = spot.rf.toFixed(2)
            canvas.appendChild(label)
          }
        }
      }
      for (const item of presentation.equipment ?? []) {
        const definition = EQUIPMENT_BY_KIND.get(item.kind)
        if (!definition) continue
        const normalized = normalizeEquipment(item)
        const topLeft = Scale.modelToCanvas(new Vec2(normalized.x, normalized.y), options)
        const k = scale * definition.modelWidth / definition.viewWidth * normalized.scale
        const centerX = topLeft.x + definition.viewWidth / 2 * k
        const centerY = topLeft.y + definition.viewHeight / 2 * k
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
        group.setAttribute('data-equipment-kind', normalized.kind)
        group.setAttribute('data-equipment-id', normalized.id)
        group.setAttribute('transform', `translate(${centerX} ${centerY}) rotate(${normalized.angle ?? 0}) scale(${k}) translate(${-definition.viewWidth / 2} ${-definition.viewHeight / 2})`)
        group.innerHTML = scopedEquipmentMarkup(definition.sourceMarkup, `equipment-${encodeURIComponent(normalized.id)}`)
        canvas.appendChild(group)
      }
      const measured = visibleCanvasBounds(canvas)
      const fallbackBox = canvas.getBBox()
      const bounds = measured?.bounds ?? { minX: fallbackBox.x, minY: fallbackBox.y, maxX: fallbackBox.x + fallbackBox.width, maxY: fallbackBox.y + fallbackBox.height }
      const outputZoom = Math.max(0.01, options.zoom)
      const margin = Math.max((measured?.fontSize ?? 12) * 0.4, 6 / outputZoom)
      const minX = bounds.minX - margin
      const minY = bounds.minY - margin
      const viewWidth = Math.max(1, bounds.maxX - bounds.minX + margin * 2)
      const viewHeight = Math.max(1, bounds.maxY - bounds.minY + margin * 2)
      const width = viewWidth * outputZoom
      const height = viewHeight * outputZoom
      canvas.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      canvas.setAttribute('viewBox', `${minX} ${minY} ${viewWidth} ${viewHeight}`)
      canvas.setAttribute('width', width.toString())
      canvas.setAttribute('height', height.toString())
      // 画布上的 ACS 标称字号用 !important 锁定；导出文件不带这条 CSS，去掉优先级让 24 px 等值直接生效。
      for (const element of canvas.querySelectorAll<SVGElement>('[style*="important"]')) {
        for (const property of [...element.style]) {
          if (element.style.getPropertyPriority(property) === 'important') element.style.setProperty(property, element.style.getPropertyValue(property))
        }
      }
      return new XMLSerializer().serializeToString(canvas)
    } finally {
      styledRender?.unobserveCanvasResize()
      styledRender?.paper.remove()
      host.remove()
    }
  }
}
