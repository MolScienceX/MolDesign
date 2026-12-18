import {
  Action,
  AtomAttr,
  atomForNewBond,
  ChemicalMimeType,
  CoordinateTransformation,
  fromBondAddition,
  fromFragmentDeletion,
  fromAtomsAttrs,
  fromNewCanvas,
  fromPaste,
  fromSgroupDeletion,
  fromTextCreation,
  fromTextUpdating,
  setExpandSGroup,
  KetSerializer,
  Struct,
  SupportedFormat,
  Vec2,
  type Atom,
  type Ketcher,
} from 'ketcher-core'
import { getSelectedPlates } from '../services/canvas/plateSelection'
import { getSelectedEquipment } from '../services/canvas/equipmentSelection'
import { $getSelection, $isRangeSelection, FORMAT_ELEMENT_COMMAND, FORMAT_TEXT_COMMAND, type LexicalEditor } from 'lexical'
import { $patchStyleText } from '@lexical/selection'
import {
  EditorAdapter,
  type ColorOverrideMap,
  type EntityRef,
  type HighlightData,
  type KetcherOptions,
  type MolToolName,
} from './editorAdapter'
import type { BracketObject, EquipmentObject } from '../services/document/graphics'
import { fontWithFallback } from '../../../../shared/fonts'
import { mapSelectionHighlights, mapSelectionOverrides } from '../services/document/documentClipboard'
import { alignToKet, buildStructIdMap, remapPresentation, type AlignedPresentation } from '../services/document/presentationIds'
import { normalizedSelection, findAtomIdAtEvent, findTextIdAtEvent } from './editorSelection'
import { applyLayoutSettings } from './editorOptions'
import { findStructureItemAtEvent } from './hitTest'
import { inlineTextFormatState, prepareExclusiveScriptSelection, sanitizeScriptNesting } from './editorText'
import { paragraphAlignment, retainParagraphFormats } from './paragraphLayout'
import { type EditorDocumentAccess, clearInternalClipboard, clipboardTarget, copyInternal, hasInternalClipboard, pasteInternal, pasteKet, selectionSubset, setInternalClipboardFingerprint, setLastCanvasPoint } from './editorClipboard'
import { flipSelection, rotateSelection } from './editorTransform'
import { checkStructure, getMoleculeProperties } from './editorCheck'
import { REQUIRED_TESTIDS } from './upstreamSurface'

export interface UnsupportedCanvasObjects {
  texts: number
  simpleObjects: number
  images: number
  multitailArrows: number
}

export interface CanvasSnapshot {
  scope: 'selection' | 'document'
  ket: string
  presentation: AlignedPresentation & { brackets: BracketObject[]; plates?: import('../services/document/graphics').PlateObject[]; equipment?: EquipmentObject[] }
  dropped: number
}

let documentAccess: EditorDocumentAccess | undefined

function requireDocumentAccess(): EditorDocumentAccess {
  if (!documentAccess) throw new Error('文档服务尚未连接到编辑器。')
  return documentAccess
}

let ketcherInstance: Ketcher | null = null
let adapterInstance: EditorAdapter | null = null
let structureHistorySuppressed = 0
let perspectivePreview: { tabId: string | null; struct: Struct; atomMap: Map<number, number>; presentation: AlignedPresentation; dropped: number } | null = null

function requireKetcher() {
  if (!ketcherInstance) {
    throw new Error('编辑器尚未初始化完成，请稍后重试。')
  }

  return ketcherInstance
}

function cloneWithAtomMap(source: Struct): { struct: Struct; atomMap: Map<number, number> } {
  const atomMap = new Map<number, number>()
  const struct = source.clone(undefined, undefined, false, atomMap)
  return { struct, atomMap }
}

function requireAdapter() {
  if (!adapterInstance) {
    throw new Error('编辑器适配器尚未初始化完成，请稍后重试。')
  }
  return adapterInstance
}

function screenPixelsPerModelUnit(): number {
  const editor = requireKetcher().editor
  return (editor.render.options.microModeScale || 40) * editor.zoom()
}

function selectedSubset(selection: EntityRef) {
  return selectionSubset(requireKetcher(), selection)
}

function captureCanvasSvg(): Promise<string>
function captureCanvasSvg(ket: string, presentation: CanvasSnapshot['presentation']): Promise<string>
async function captureCanvasSvg(ket?: string, presentation?: CanvasSnapshot['presentation']): Promise<string> {
  const adapter = requireAdapter()
  if (ket !== undefined && presentation !== undefined) return adapter.captureCanvasSvg(ket, presentation)
  const snapshot = await editorService.getCanvasSnapshot('document')
  return adapter.captureCanvasSvg(snapshot.ket, snapshot.presentation)
}

type InlineTextElement = HTMLElement & { __moldTextRange?: Range }

/** 普通画布文字与结构标签的富文本编辑区共用同一套字体、符号和选区处理。 */
const RICH_TEXT_EDITOR_SELECTOR = '.inline-text-editor [contenteditable="true"], .atom-label-editor [contenteditable="true"]'

export function saveInlineTextSelection(): void {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return
  const node = selection.getRangeAt(0).commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  const editor = element?.closest<InlineTextElement>(RICH_TEXT_EDITOR_SELECTOR)
  if (editor) editor.__moldTextRange = selection.getRangeAt(0).cloneRange()
}

/** Selection survives focus moving to a toolbar input, including a native colour picker. */
export function selectedLabelRange(editor: HTMLElement): Range | null {
  saveInlineTextSelection()
  const range = (editor as InlineTextElement).__moldTextRange
  return range && !range.collapsed && editor.contains(range.commonAncestorContainer) ? range : null
}

function inlineTextEditor(): InlineTextElement | null {
  saveInlineTextSelection()
  const selection = window.getSelection()
  if (selection?.rangeCount) {
    const node = selection.getRangeAt(0).commonAncestorContainer
    const element = node instanceof Element ? node : node.parentElement
    const editor = element?.closest<InlineTextElement>(RICH_TEXT_EDITOR_SELECTOR)
    if (editor) return editor
  }
  const active = document.activeElement
  if (active instanceof HTMLElement && active.matches(RICH_TEXT_EDITOR_SELECTOR)) return active
  return document.querySelector<InlineTextElement>(RICH_TEXT_EDITOR_SELECTOR)
}

function focusInlineTextEditor(editor: InlineTextElement): void {
  const range = editor.__moldTextRange
  editor.focus()
  if (range) {
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
}

function plainTextContent(text: string): string {
  return JSON.stringify({
    root: {
      children: [{
        children: [{ detail: 0, format: 0, mode: 'normal', style: '', text, type: 'text', version: 1 }],
        direction: null, format: '', indent: 0, type: 'paragraph', version: 1,
      }],
      direction: null, format: '', indent: 0, type: 'root', version: 1,
    },
  })
}

function escapeTextHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function lexicalNodeHtml(node: Record<string, unknown>): string {
  if (node.type === 'text') {
    const format = typeof node.format === 'number' ? node.format : 0
    let html = escapeTextHtml(String(node.text ?? '')).replace(/\n/g, '<br>')
    const style = [typeof node.style === 'string' ? node.style : '', typeof node.font === 'string' ? `font-family:${node.font}` : ''].filter(Boolean).join(';')
    if (style) html = `<span style="${escapeTextHtml(style)}">${html}</span>`
    if (format & 32) html = `<sub>${html}</sub>`
    if (format & 64) html = `<sup>${html}</sup>`
    if (format & 8) html = `<u>${html}</u>`
    if (format & 2) html = `<i>${html}</i>`
    if (format & 1) html = `<b>${html}</b>`
    return html
  }
  const children = Array.isArray(node.children) ? node.children as Array<Record<string, unknown>> : []
  const html = children.map(lexicalNodeHtml).join('')
  if (node.type === 'paragraph') {
    const align = paragraphAlignment(node.alignment ?? node.format)
    return `<div${align ? ` style="text-align: ${align}"` : ''}>${html}</div>`
  }
  return html
}

function lexicalTextHtml(content: string): string {
  try {
    const root = JSON.parse(content).root as Record<string, unknown>
    return lexicalNodeHtml(root)
  } catch {
    return escapeTextHtml(content)
  }
}

function htmlTextContent(html: string, fallback: string): string {
  if (!html) return plainTextContent(fallback)
  const body = new DOMParser().parseFromString(html, 'text/html').body
  const textChildren = (node: Node, format = 0, style = ''): Array<Record<string, unknown>> => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      return text ? [{ detail: 0, format, mode: 'normal', style, text, type: 'text', version: 1 }] : []
    }
    if (!(node instanceof HTMLElement)) return []
    if (node.tagName === 'BR') return [{ detail: 0, format, mode: 'normal', style, text: '\n', type: 'text', version: 1 }]
    let nextFormat = format
    if (node.tagName === 'B' || node.tagName === 'STRONG' || Number(node.style.fontWeight) >= 600 || node.style.fontWeight === 'bold') nextFormat |= 1
    if (node.tagName === 'I' || node.tagName === 'EM' || node.style.fontStyle === 'italic') nextFormat |= 2
    if (node.tagName === 'U' || node.style.textDecoration.includes('underline')) nextFormat |= 8
    if (node.tagName === 'SUB') nextFormat |= 32
    if (node.tagName === 'SUP') nextFormat |= 64
    const fontFamily = node.style.fontFamily || (node.tagName === 'FONT' ? node.getAttribute('face') : '')
    const styles = [style, fontFamily && `font-family: ${fontFamily}`, node.style.fontSize && `font-size: ${node.style.fontSize}`]
      .filter(Boolean).join('; ')
    const children = [...node.childNodes].flatMap((child) => textChildren(child, nextFormat, styles))
    if (fontFamily) children.forEach((child) => { child.font ??= fontFamily })
    return children
  }
  const paragraph = (nodes: Node[], alignment = '') => ({
    children: nodes.flatMap((node) => textChildren(node)),
    direction: null,
    format: paragraphAlignment(alignment) ?? 'left',
    alignment: alignment === 'justify' ? undefined : paragraphAlignment(alignment) ?? 'left',
    indent: 0,
    type: 'paragraph',
    version: 1,
  })
  // contentEditable can mix top-level text with blocks after Shift+Enter or an
  // alignment command. Keep their original order, including empty paragraphs.
  const paragraphs: ReturnType<typeof paragraph>[] = []
  function collectBlocks(container: HTMLElement, inheritedAlignment: string) {
    const alignment = container.style.textAlign || container.getAttribute('align') || inheritedAlignment
    let inline: Node[] = []
    for (const node of container.childNodes) {
      if (node instanceof HTMLElement && ['DIV', 'P'].includes(node.tagName)) {
        if (inline.length) paragraphs.push(paragraph(inline, alignment))
        inline = []
        collectBlocks(node, alignment)
      } else inline.push(node)
    }
    if (inline.length || !container.childNodes.length) paragraphs.push(paragraph(inline, alignment))
  }
  collectBlocks(body, 'left')
  return JSON.stringify({
    root: { children: paragraphs, direction: null, format: '', indent: 0, type: 'root', version: 1 },
  })
}

function clickEditorCommand(testId: string, visibleEditorOnly = true) {
  const scope = visibleEditorOnly
    ? '[data-ketcher-editor]:not([style*="display: none"]) '
    : ''
  const button = document.querySelector(
    `${scope}[data-testid="${testId}"]`,
  )
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`编辑器命令不可用：${testId}`)
  }
  button.click()
}

export const editorService = {
  connectDocument(access: EditorDocumentAccess) {
    documentAccess = access
  },

  init(ketcher: Ketcher, container?: HTMLElement) {
    adapterInstance?.dispose()
    ketcherInstance = ketcher
    window.ketcher = ketcher
    const editorContainer = container ?? document.querySelector<HTMLElement>('[data-ketcher-editor]')
    adapterInstance = editorContainer ? new EditorAdapter(ketcher, editorContainer) : null
    ketcher.structService?.addKetcherId?.(ketcher.id)
  },

  get() {
    return ketcherInstance
  },

  /** 构造空结构：文档域不直接引用上游包，统一经此入口取 new Struct()。 */
  emptyStruct(): Struct {
    return new Struct()
  },

  clearInternalClipboard,
  hasInternalClipboard,
  setInternalClipboardFingerprint,
  setLastCanvasPoint,

  selectTool(name: MolToolName, opts?: unknown, activeId?: string, nativeTestId?: string) {
    requireAdapter().selectTool(name, opts, activeId, nativeTestId)
  },

  currentToolState() {
    return requireAdapter().currentToolState()
  },

  rotateSelection() {
    return rotateSelection(this)
  },

  findTextId(event: MouseEvent | PointerEvent) {
    const editor = requireKetcher().editor as unknown as Parameters<typeof findTextIdAtEvent>[0]
    return findTextIdAtEvent(editor, event, CoordinateTransformation.pageToModel as never, screenPixelsPerModelUnit())
  },

  findLabelAtomId(event: MouseEvent | PointerEvent): number | null {
    const target = event.target instanceof Element ? event.target.closest('text') : null
    if (target) {
      for (const [id, atom] of requireKetcher().editor.render.ctab.atoms) {
        if (atom.visel.paths.some((path) => path.node === target)) return id
      }
    }
    return this.findAtomId(event)
  },

  isNeutralTerminalAtom(id: number): boolean {
    const struct = requireKetcher().editor.struct()
    const atom = struct.atoms.get(id)
    if (!atom || atom.charge || atom.radical || atom.isotope || atom.explicitValence >= 0 || atom.implicitHCount != null) return false
    const adjacent = [...struct.bonds.values()].filter(({ begin, end }) => begin === id || end === id)
    return adjacent.length === 1 && adjacent[0].type === 1
  },

  findAtomId(event: MouseEvent | PointerEvent) {
    const editor = requireKetcher().editor as unknown as Parameters<typeof findAtomIdAtEvent>[0]
    return findAtomIdAtEvent(editor, event, CoordinateTransformation.pageToModel as never, screenPixelsPerModelUnit())
  },

  findStructureItem(event: MouseEvent | PointerEvent) {
    return findStructureItemAtEvent(requireKetcher().editor, event)
  },

  editableAtomLabel(id: number): string {
    const atom = requireKetcher().editor.struct().atoms.get(id)
    if (!atom || !this.isNeutralTerminalAtom(id)) return atom?.label ?? ''
    const groups: Record<string, string> = { C: 'CH₃', N: 'NH₂', O: 'OH', S: 'SH' }
    return Object.hasOwn(groups, atom.label) ? groups[atom.label] : atom.label
  },

  atomLabel(atomId: number): string {
    const struct = requireKetcher().editor.struct()
    return struct.atoms.get(atomId)?.label ?? ''
  },

  atomProperties(atomId: number): { charge: number; radical: number } {
    const atom = requireKetcher().editor.struct().atoms.get(atomId)
    return { charge: atom?.charge ?? 0, radical: atom?.radical ?? 0 }
  },

  /** 改原子标签：上游签名是 fromAtomsAttrs(restruct, ids, attrs, reset)，第四参显式 false 保留其它属性。 */
  updateAtomLabel(atomId: number, label: string) {
    const editor = requireKetcher().editor
    editor.update(fromAtomsAttrs(editor.render.ctab, [atomId], { label }, false))
  },

  /** 精确设置形式电荷/自由基；与 Ketcher 的累加电荷工具不同，同号重复设置不会叠加。 */
  updateAtomProperties(atomId: number, attrs: { charge?: number | null; radical?: number }) {
    const editor = requireKetcher().editor
    editor.update(fromAtomsAttrs(editor.render.ctab, [atomId], attrs, false))
  },

  placeOnCanvas(activeId: string, insert: (event: PointerEvent) => void) {
    requireAdapter().placeOnCanvas(activeId, insert)
  },

  placeAtomTarget(activeId: string, apply: (atomId: number) => void) {
    requireAdapter().placeAtomTarget(activeId, apply)
  },

  flipSelection(direction: 'horizontal' | 'vertical') {
    return flipSelection(this, direction)
  },

  deleteSelection() {
    if (!this.hasSelection()) return false
    const editor = requireKetcher().editor
    editor.update(fromFragmentDeletion(editor.render.ctab, this.selection()))
    editor.selection(null)
    return true
  },

  async selectTemplate(content: string, activeId: string) {
    const ket = content.trimStart().startsWith('{') ? content : await this.convertDocument(content)
    const struct = new KetSerializer().deserialize(ket)
    this.selectTool('template', { struct }, activeId)
  },

  /** 转化结构：在指定位置插入一份独立片段，不替换原图、不与已有原子或键成键。 */
  insertImportedFragment(ket: string, clientX: number, clientY: number) {
    const editor = requireKetcher().editor
    const fragment = new KetSerializer().deserialize(ket)
    if (fragment.atoms.size === 0) throw new Error('输入没有解析出可放置的结构。')
    const point = CoordinateTransformation.pageToModel({ clientX, clientY } as PointerEvent, editor.render)
    const [paste] = fromPaste(editor.render.ctab, fragment, point, 0, false, false)
    editor.update(paste)
    this.selectTool('select', 'rectangle')
  },

  selectFunctionalGroup(content: string, activeId: string) {
    const fragment = new KetSerializer().deserialize(content)
    const anchor = fragment.atoms.get(0)
    if (!anchor) throw new Error('基团模板缺少连接原子。')
    const { editor } = requireKetcher()
    requireAdapter().placeOnCanvas(activeId, (event) => {
      const targetId = this.findAtomId(event)
      const target = targetId === null ? undefined : editor.struct().atoms.get(targetId)
      if (targetId !== null && target?.label !== 'C') {
        window.dispatchEvent(new CustomEvent('moldesign:tool-error', { detail: '基团只能连接到一个明确的碳原子。' }))
        return
      }
      const ctab = editor.render.ctab
      const point = targetId === null
        ? CoordinateTransformation.pageToModel(event, editor.render)
        : atomForNewBond(ctab, targetId, { type: 1 }).pos
      const angle = target ? Math.atan2(point.y - target.pp.y, point.x - target.pp.x) : 0
      const corner = point.add(fragment.getCoordBoundingBox().min.sub(anchor.pp).rotate(angle))
      const [paste, inserted] = fromPaste(ctab, fragment, corner, angle, false, true)
      if (targetId !== null) {
        const [bond] = fromBondAddition(ctab, { type: 1 }, targetId, inserted.atoms[0])
        editor.update(bond.mergeWith(paste))
      } else {
        editor.update(paste)
      }
      editor.selection(null)
    })
  },

  functionalGroupSelection(): number {
    const selected = new Set(this.selection().atoms ?? [])
    const groups = [...requireKetcher().editor.struct().sgroups.values()].filter((sgroup) =>
      sgroup.type === 'SUP' && (selected.size === 0 || sgroup.atoms.some((id) => selected.has(id))),
    )
    if (groups.length === 0) throw new Error('请先选择要操作的基团。')
    if (groups.length > 1) throw new Error('一次只展开、收合或解组一个基团，请先明确选择。')
    const group = groups[0]
    const members = new Set(group.atoms)
    const externalBonds = [...requireKetcher().editor.struct().bonds.values()].filter((bond) => members.has(bond.begin) !== members.has(bond.end))
    if (externalBonds.length > 1) throw new Error('每个结构型基团只允许一个外部连接，请先解除多余连接。')
    return group.id
  },

  expandFunctionalGroup(expanded: boolean) {
    const ketcher = requireKetcher()
    ketcher.editor.update(setExpandSGroup(ketcher.editor.render.ctab, this.functionalGroupSelection(), { expanded }))
  },

  ungroupFunctionalGroup() {
    const ketcher = requireKetcher()
    ketcher.editor.update(fromSgroupDeletion(ketcher.editor.render.ctab, this.functionalGroupSelection()))
  },

  setActiveTool(id: string) {
    requireAdapter().setActiveTool(id)
  },

  currentTool() {
    return adapterInstance?.currentTool() ?? 'select'
  },

  currentToolId() {
    return adapterInstance?.currentToolId() ?? 'select:rectangle'
  },

  clickAdapterCommand(testId: string) {
    requireAdapter().clickCommand(testId)
  },

  getOptions(): KetcherOptions {
    return requireAdapter().getOptions()
  },

  applyOptions(patch: Partial<KetcherOptions>) {
    requireAdapter().applyOptions(patch)
  },

  zoomToFit() {
    requireAdapter().zoomToFit()
  },

  centerView(fitLoadedStructure = false) {
    if (fitLoadedStructure) {
      const editor = requireKetcher().editor
      editor.zoomAccordingContent(editor.struct())
    }
    requireAdapter().centerView()
  },

  resetView() {
    requireAdapter().zoomReset()
    requireAdapter().centerView()
  },

  selection(): EntityRef {
    return requireAdapter().selection()
  },

  setHighlight(target: EntityRef, color: string | null) {
    requireAdapter().setHighlight(target, color)
  },

  fillRing(target: EntityRef, color: string | null) {
    requireAdapter().fillRing(target, color)
  },

  getHighlights(): HighlightData[] {
    return adapterInstance?.getHighlights() ?? []
  },

  setHighlights(highlights: HighlightData[]) {
    requireAdapter().setHighlights(highlights)
  },

  ringSelection(): EntityRef {
    return requireAdapter().ringSelection()
  },

  applyColorOverrides(map: ColorOverrideMap) {
    requireAdapter().applyColorOverrides(map)
  },

  hasSelection() {
    if (!adapterInstance) return false
    return Object.values(this.selection()).some((ids) => Array.isArray(ids) && ids.length > 0)
  },

  selectionRevision() {
    window.dispatchEvent(new Event('moldesign:selection-change'))
  },

  async getSelectionKet() {
    return (await this.getCanvasSnapshot()).ket
  },

  async getSelectionPresentation() {
    if (!this.hasSelection()) return undefined
    return (await this.getCanvasSnapshot()).presentation
  },

  /** 透视预览期间执行选区导出：临时切到已确认结构，算完立即恢复预览与选区。 */
  withConfirmedGeometry<T>(operation: () => T): T {
    const activeTab = documentAccess?.getActiveTabId?.()
    if (!perspectivePreview || (perspectivePreview.tabId && activeTab !== perspectivePreview.tabId)) return operation()
    const editor = requireKetcher().editor
    const current = editor.struct()
    const saved = [...current.atoms.entries()].map(([id, atom]) => [id, atom.pp.x, atom.pp.y] as const)
    try {
      // 只在当前结构上临时改坐标，保持原编号与选区身份。
      for (const [id, atom] of current.atoms) {
        const confirmed = perspectivePreview.struct.atoms.get(perspectivePreview.atomMap.get(id) ?? id)
        if (confirmed) {
          atom.pp.x = confirmed.pp.x
          atom.pp.y = confirmed.pp.y
        }
      }
      return operation()
    } finally {
      for (const [id, x, y] of saved) {
        const atom = current.atoms.get(id)
        if (atom) {
          atom.pp.x = x
          atom.pp.y = y
        }
      }
      editor.render.update(true)
    }
  },

  async getCanvasSnapshot(scope: 'selection-or-document' | 'document' = 'selection-or-document'): Promise<CanvasSnapshot> {
    const ketcher = requireKetcher()
    const overrides = documentAccess?.getColorOverrides() ?? { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }
    // 保存、导出与切稿快照只取已提交的高亮；试色预览尚未写入 documentStore。
    const highlights = documentAccess?.getHighlights() ?? []
    const brackets = documentAccess?.getBrackets() ?? []
    const plates = documentAccess?.getPlates?.() ?? []
    const equipment = documentAccess?.getEquipment?.() ?? []
    const target = clipboardTarget(this, brackets, scope)
    const plateSelection = scope === 'document' ? null : getSelectedPlates()
    const selectedPlates = plateSelection && plateSelection.ownerTabId === documentAccess?.getActiveTabId?.()
      ? plates.filter(({ id }) => plateSelection.ids.has(id))
      : []
    const selected = scope === 'document' ? null : getSelectedEquipment()
    const selectedEquipment = selected && selected.ownerTabId === documentAccess?.getActiveTabId?.()
      ? equipment.filter(({ id }) => selected.ids.has(id))
      : []
    if (target.bracketsOnly || ((selectedPlates.length || selectedEquipment.length) && !target.selection)) {
      return {
        scope: 'selection',
        ket: new KetSerializer().serialize(new Struct()),
        presentation: { overrides: { mol: overrides.mol, atoms: {}, bonds: {} }, highlights: [], brackets: target.bracketsOnly ? target.brackets : [], plates: selectedPlates, equipment: selectedEquipment },
        dropped: 0,
      }
    }
    if (target.selection) {
      const selection = target.selection
      const { ket, maps, struct } = this.withConfirmedGeometry(() => selectedSubset(selection))
      const aligned = remapPresentation({
        overrides: mapSelectionOverrides(overrides, selection, maps),
        highlights: mapSelectionHighlights(highlights, selection, maps),
      }, buildStructIdMap(struct, new KetSerializer().deserialize(ket)))
      return {
        scope: 'selection',
        ket,
        presentation: { overrides: aligned.overrides, highlights: aligned.highlights, brackets: target.brackets, plates: selectedPlates, equipment: selectedEquipment },
        dropped: aligned.dropped,
      }
    }
    const ket = await this.getKet()
    const activeTab = documentAccess?.getActiveTabId?.()
    if (perspectivePreview && (!perspectivePreview.tabId || activeTab === perspectivePreview.tabId)) {
      return {
        scope: 'document',
        ket,
        presentation: { ...perspectivePreview.presentation, brackets, plates, equipment },
        dropped: perspectivePreview.dropped,
      }
    }
    const aligned = alignToKet(ketcher.editor.struct(), ket, { overrides, highlights })
    return {
      scope: 'document',
      ket,
      presentation: { overrides: aligned.overrides, highlights: aligned.highlights, brackets, plates, equipment },
      dropped: aligned.dropped,
    }
  },

  captureCanvasSvg,
  captureChargedPreview(ket: string, style: KetcherOptions): Promise<string> {
    const aligned = alignToKet(requireKetcher().editor.struct(), ket, {
      overrides: requireDocumentAccess().getColorOverrides(), highlights: [],
    })
    return requireAdapter().captureCanvasSvg(ket, { ...aligned, brackets: [] }, style)
  },

  getUnsupportedCanvasObjects(): UnsupportedCanvasObjects {
    const struct = requireKetcher().editor.struct()
    return {
      texts: struct.texts?.size ?? 0,
      simpleObjects: struct.simpleObjects?.size ?? 0,
      images: struct.images?.size ?? 0,
      multitailArrows: struct.multitailArrows?.size ?? 0,
    }
  },

  getAtomPositions(atomIds: number[]) {
    const struct = requireKetcher().editor.struct()
    return atomIds.flatMap((id) => {
      const point = struct.atoms.get(id)?.pp
      return point ? [{ id, x: point.x, y: point.y }] : []
    })
  },

  clientPointToModel(clientX: number, clientY: number): Vec2 {
    return CoordinateTransformation.pageToModel({ clientX, clientY } as PointerEvent, requireKetcher().editor.render)
  },

  modelToClientScale(): number {
    const editor = requireKetcher().editor
    return Math.max(0.01, editor.render.options.microModeScale * editor.zoom())
  },

  getSelectedAtomPositions() {
    return this.getAtomPositions(this.selection().atoms ?? [])
  },

  /** 透视期间用初始快照计算预览；完成时才由对话框记一条历史。 */
  structureSnapshot(): Struct {
    return cloneWithAtomMap(requireKetcher().editor.struct()).struct
  },

  applyStructureSnapshot(struct: Struct) {
    structureHistorySuppressed += 1
    try {
      requireKetcher().editor.struct(struct.clone(), false)
    } finally {
      structureHistorySuppressed -= 1
    }
  },

  setProjectedAtomPositions(points: Array<{ id: number; point: Vec2 }>, recordHistory = true) {
    const editor = requireKetcher().editor
    if (!recordHistory) {
      // 预览直接改当前结构的原子坐标，不替换结构，保留删除后 1…11 的编号身份。
      const projected = editor.struct()
      for (const { id, point } of points) {
        const atom = projected.atoms.get(id)
        if (atom) {
          atom.pp.x = point.x
          atom.pp.y = point.y
        }
      }
      editor.render.update(true)
      return
    }
    const struct = editor.struct()
    for (const { id, point } of points) {
      const atom = struct.atoms.get(id)
      if (atom) atom.pp = point
    }
    editor.struct(struct)
  },

  /** 取消透视：只把本次投影涉及的原子放回打开时坐标，保留后来画的键和原子。 */
  restoreProjectedAtomPositions(points: Array<{ id: number; x: number; y: number }>) {
    this.setProjectedAtomPositions(points.map((point) => ({ id: point.id, point: new Vec2(point.x, point.y) })), false)
  },

  isStructureHistorySuppressed() {
    return structureHistorySuppressed > 0
  },

  structureUndoDepth() {
    return adapterInstance?.structureUndoDepth() ?? 0
  },

  structureRedoDepth() {
    return adapterInstance?.structureRedoDepth() ?? 0
  },

  isTextEditing() {
    const active = document.activeElement as (HTMLElement & { __lexicalEditor?: LexicalEditor }) | null
    return Boolean(document.querySelector('.inline-text-editor')) || Boolean(active?.__lexicalEditor)
  },

  // upstream-assumption: A-06
  verifyEditorCommandSurface(): string[] {
    return REQUIRED_TESTIDS.filter((testId) => !document.querySelector(`[data-testid="${testId}"]`))
  },

  async setMolecule(struct: string, options?: Parameters<Ketcher['setMolecule']>[1]) {
    await requireKetcher().setMolecule(struct, options)
  },

  async automapReaction(mode: 'keep' | 'clear') {
    const ketcher = requireKetcher()
    const ket = await ketcher.getKet()
    const result = await ketcher.structService.automap({
      struct: ket,
      mode,
      output_format: ChemicalMimeType.KET,
    })
    return result.struct
  },

  async pasteKet(ket: string, current: () => boolean) {
    return pasteKet(requireKetcher(), ket, current)
  },

  async convertDocument(struct: string) {
    const result = await requireKetcher().structService.convert({
      struct,
      output_format: ChemicalMimeType.KET,
    })
    return result.struct
  },

  commitReactionMapping(ket: string) {
    const { editor } = requireKetcher()
    const source = editor.struct()
    const mapped = new KetSerializer().deserialize(ket)
    const mismatch = '映射结果无法与画布原子一一对应，图稿未更改。'
    if (source.atoms.size !== mapped.atoms.size) throw new Error(mismatch)
    // Indigo 写回坐标时会舍入为单精度。跨网格边界也要匹配容差内的同元素原子。
    const tolerance = 1e-4
    const cell = (coordinate: number) => Math.floor(coordinate / tolerance)
    const key = (label: string, column: number, row: number) => JSON.stringify([label, column, row])
    const mappedCells = new Map<string, Atom[]>()
    mapped.atoms.forEach((atom) => {
      const position = key(atom.label, cell(atom.pp.x), cell(atom.pp.y))
      const bucket = mappedCells.get(position)
      if (bucket) bucket.push(atom)
      else mappedCells.set(position, [atom])
    })

    const offsets = [-1, 0, 1]
    const matched = new Set<Atom>()
    const action = new Action()
    source.atoms.forEach((atom, id) => {
      const column = cell(atom.pp.x)
      const row = cell(atom.pp.y)
      let match: Atom | undefined
      for (const dx of offsets) {
        for (const dy of offsets) {
          const candidates = mappedCells.get(key(atom.label, column + dx, row + dy)) ?? []
          for (const candidate of candidates) {
            if (Math.abs(candidate.pp.x - atom.pp.x) > tolerance || Math.abs(candidate.pp.y - atom.pp.y) > tolerance) continue
            if (match) throw new Error(mismatch)
            match = candidate
          }
        }
      }
      if (!match || matched.has(match)) throw new Error(mismatch)
      matched.add(match)
      if (atom.aam !== match.aam) action.addOp(new AtomAttr(id, 'aam', match.aam))
    })
    if (!action.isDummy()) editor.update(action.perform(editor.render.ctab))
  },

  async setMoleculeFromDocument(struct: string) {
    await requireKetcher().setMolecule(await this.convertDocument(struct))
    this.restoreParagraphFormatsFromKet(struct)
  },

  /** KET 的段落对齐在载入时只进排版字段；重建应用文本对象，保留右对齐等段落格式。 */
  restoreParagraphFormatsFromKet(ket: string) {
    let document: { root?: { nodes?: Array<{ $ref?: string }> } } & Record<string, unknown>
    try {
      document = JSON.parse(ket)
    } catch {
      return
    }
    const entries = (document.root?.nodes ?? []).map((node) => node.$ref ? document[node.$ref] as Record<string, unknown> : node as unknown as Record<string, unknown>)
    const textEntries = entries.filter((entry) => entry.type === 'text')
    if (textEntries.length === 0) return
    const editor = requireKetcher().editor
    const struct = editor.struct()
    const texts = [...struct.texts.values()]
    const used = new Set<number>()
    let changed = false
    for (const entry of textEntries) {
      const box = entry.boundingBox as { x?: number; y?: number } | undefined
      const data = entry.data as { content?: string; position?: { x?: number; y?: number } } | undefined
      const sourcePosition = data?.position ?? box
      let positioned: number | undefined
      if (sourcePosition && typeof sourcePosition.x === 'number' && typeof sourcePosition.y === 'number') {
        positioned = texts.findIndex((text, index) => !used.has(index) &&
          Math.abs(text.position.x - sourcePosition.x!) < 0.001 &&
          Math.abs(text.position.y + sourcePosition.y!) < 0.001)
        if (positioned < 0) positioned = undefined
      }
      // 坐标被重排时按源条目与目标对象的顺序一一对应，绝不把第二条内容写进第一个对象。
      const targetIndex = positioned ?? texts.findIndex((_, index) => !used.has(index))
      if (targetIndex === undefined || targetIndex < 0) continue
      used.add(targetIndex)
      const target = texts[targetIndex]
      const paragraphs = entry.paragraphs as Array<{ parts?: Array<{ text?: string; format?: number; style?: string }>; alignment?: string; format?: string | number; indent?: number }> | undefined
      if (data?.content) {
        target.content = data.content
      } else if (Array.isArray(paragraphs)) {
        target.content = JSON.stringify({
          root: {
            children: paragraphs.map((paragraph) => ({
              type: 'paragraph',
              alignment: paragraphAlignment(paragraph.alignment ?? paragraph.format),
              format: paragraphAlignment(paragraph.alignment ?? paragraph.format) ?? 'left',
              indent: paragraph.indent ?? 0,
              direction: null,
              children: (paragraph.parts ?? []).map((part) => ({
                type: 'text',
                text: part.text ?? '',
                format: part.format ?? 0,
                style: part.style ?? '',
                detail: 0,
                mode: 'normal',
              })),
            })),
          },
        })
      } else {
        continue
      }
      changed = true
    }
    if (changed) editor.render.update(true)
  },

  /** 打开透视时冻结一份“已确认坐标”的结构；保存读取它，不读取画布上的临时投影。 */
  beginPerspectivePreview() {
    if (perspectivePreview) return
    const source = requireKetcher().editor.struct()
    const snapshot = cloneWithAtomMap(source)
    const aligned = alignToKet(source, new KetSerializer().serialize(snapshot.struct), {
      overrides: documentAccess?.getColorOverrides() ?? { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} },
      highlights: documentAccess?.getHighlights() ?? [],
    })
    perspectivePreview = {
      tabId: documentAccess?.getActiveTabId?.() ?? null,
      struct: snapshot.struct,
      atomMap: snapshot.atomMap,
      presentation: { overrides: aligned.overrides, highlights: aligned.highlights },
      dropped: aligned.dropped,
    }
  },

  endPerspectivePreview() {
    perspectivePreview = null
  },

  async getKet() {
    const ketcher = requireKetcher()
    const activeTab = documentAccess?.getActiveTabId?.()
    if (perspectivePreview && (!perspectivePreview.tabId || activeTab === perspectivePreview.tabId)) {
      const struct = perspectivePreview.struct
      const texts = Array.from(struct.texts?.values() ?? [], text => ({ position: { ...text.position }, content: text.content }))
      return retainParagraphFormats(new KetSerializer().serialize(struct), texts)
    }
    const texts = Array.from(ketcher.editor.struct().texts?.values() ?? [], text => ({ position: { ...text.position }, content: text.content }))
    return retainParagraphFormats(await ketcher.getKet(), texts)
  },

  /**
   * B7-09B：同步捕获发起核磁请求那一刻的结构 KET。
   * 有选区时与 getCanvasSnapshot 的 selection 分支一致；否则直接序列化当前结构。
   * 之后的异步 molfile 转换不再读活动编辑器，切标签不会把另一份图稿带进结果窗。
   */
  captureNmrKet(): string {
    const ketcher = requireKetcher()
    if (this.hasSelection()) return selectedSubset(this.selection()).ket
    return new KetSerializer().serialize(ketcher.editor.struct())
  },

  async copyInternal(checkTarget: () => void, scope: 'selection-or-document' | 'document' = 'selection-or-document') {
    return copyInternal(this, requireDocumentAccess(), checkTarget, scope)
  },

  async pasteInternal(current: () => boolean) {
    return pasteInternal(this, requireDocumentAccess(), current)
  },

  async getSmiles() {
    return requireKetcher().getSmiles()
  },

  async getMolfile(format: 'v2000' | 'v3000') {
    return this.getMolfileFromKet(await this.getKet(), format)
  },

  async getRxn(format: 'v2000' | 'v3000' = 'v2000') {
    return this.getRxnFromKet(await this.getKet(), format)
  },

  async getRxnFromKet(ket: string, format: 'v2000' | 'v3000' = 'v2000', selection?: EntityRef) {
    const struct = new KetSerializer().deserialize(ket)
    const formatter = requireKetcher().formatterFactory.create(
      format === 'v3000' ? SupportedFormat.rxnV3000 : SupportedFormat.rxn,
    )
    return formatter.getStringFromStructureAsync(struct, undefined, selection)
  },

  async getMolfileFromKet(ket: string, format: 'v2000' | 'v3000' = 'v3000', selection?: EntityRef) {
    const struct = new KetSerializer().deserialize(ket)
    const formatter = requireKetcher().formatterFactory.create(
      format === 'v3000' ? SupportedFormat.molV3000 : SupportedFormat.mol,
    )
    return formatter.getStringFromStructureAsync(struct, undefined, selection)
  },

  async formatKet(ket: string, format: SupportedFormat) {
    const struct = new KetSerializer().deserialize(ket)
    return requireKetcher().formatterFactory.create(format).getStringFromStructureAsync(struct)
  },

  async getSdf() {
    return requireKetcher().getSdf()
  },

  async getCml() {
    return requireKetcher().getCml()
  },

  async getCDXml() {
    return requireKetcher().getCDXml()
  },

  async getCDX() {
    return requireKetcher().getCDX()
  },

  async layout() {
    applyLayoutSettings(requireKetcher())
    await requireKetcher().layout()
  },

  async aromatize() {
    await requireKetcher().aromatize()
  },

  /** 同一个入口按整图环态切换：只要还有环未呈芳香键就整体芳香化，否则整体去芳香化。 */
  async toggleAromatize(): Promise<'unchanged' | 'failed' | void> {
    const tabId = documentAccess?.getActiveTabId?.() ?? null
    const epoch = documentAccess?.getTabEpoch?.() ?? 0
    const revision = documentAccess?.getDocumentRevision?.() ?? 0
    const isCurrent = () => (!tabId || documentAccess?.getActiveTabId?.() === tabId)
      && (documentAccess?.getTabEpoch?.() ?? 0) === epoch
      && (documentAccess?.getDocumentRevision?.() ?? 0) === revision
    const source = await this.getKet()
    if (!isCurrent()) return
    const sourceStruct = requireKetcher().editor.struct().clone()
    if (sourceStruct.bonds.size === 0) return 'unchanged'
    const mappedResult = (result: Struct): { struct: Struct; changed: boolean } | null => {
      const maps = buildStructIdMap(sourceStruct, result)
      if (maps.unmatchedAtoms > 0 || maps.unmatchedBonds > 0 || maps.bonds.size !== sourceStruct.bonds.size) return null
      const preserved = sourceStruct.clone()
      let changed = false
      for (const [sourceBondId, resultBondId] of maps.bonds) {
        const sourceBond = preserved.bonds.get(sourceBondId)
        const resultBond = result.bonds.get(resultBondId)
        if (!sourceBond || !resultBond) return null
        if (sourceBond.type !== resultBond.type) changed = true
        ;(sourceBond as unknown as { type: number }).type = resultBond.type
      }
      return { struct: preserved, changed }
    }
    let converted: { struct: Struct; changed: boolean } | null = null
    try {
      const indigo = (requireKetcher() as unknown as {
        _indigo: { aromatize(struct: Struct): Promise<Struct>; dearomatize(struct: Struct): Promise<Struct> }
      })._indigo
      const aromatic = mappedResult(await indigo.aromatize(sourceStruct))
      if (!isCurrent()) return
      if (!aromatic) return 'failed'
      if (aromatic.changed) {
        converted = aromatic
      } else {
        converted = mappedResult(await indigo.dearomatize(sourceStruct))
      }
    } catch {
      converted = null
    }
    if (!isCurrent()) return
    if (!converted) return 'failed'
    if (!converted.changed) return 'unchanged'
    // 最后一次 await 之后到同步写入之间不再查找编辑器或调用异步命令。
    if ((await this.getKet()) !== source || !isCurrent()) return
    const selection = this.selection()
    requireKetcher().editor.struct(converted.struct, false)
    if (selection.atoms?.length) requireKetcher().editor.selection({ atoms: selection.atoms })
  },

  async dearomatize() {
    await requireKetcher().dearomatize()
  },

  clear() {
    const editor = requireKetcher().editor
    editor.struct(null as never)
    editor.clearHistory()
    editor.centerStruct()
  },

  clearHistory() {
    requireKetcher().editor.clearHistory()
  },

  undo() {
    const editor = requireKetcher().editor as unknown as {
      undo: () => void
      focusCliparea: () => void
    }
    editor.undo()
    editor.focusCliparea()
  },

  redo() {
    const editor = requireKetcher().editor as unknown as {
      redo: () => void
      focusCliparea: () => void
    }
    editor.redo()
    editor.focusCliparea()
  },

  openSettings() {
    clickEditorCommand('settings-button')
  },

  async checkStructure() {
    return checkStructure(requireKetcher())
  },

  async getMoleculeProperties() {
    return getMoleculeProperties(requireKetcher())
  },

  selectAll() {
    const editor = requireKetcher().editor
    editor.selection('all')
    editor.focusCliparea()
  },

  getTextFormatState() {
    const state = { bold: false, italic: false, underline: false, subscript: false, superscript: false }
    const inline = document.querySelector<InlineTextElement>('.inline-text-editor [contenteditable="true"]')
    if (inline) {
      const selection = window.getSelection()
      const range = selection?.rangeCount && inline.contains(selection.getRangeAt(0).commonAncestorContainer)
        ? selection.getRangeAt(0)
        : inline.__moldTextRange
      return inlineTextFormatState(inline, range)
    }
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !active.isContentEditable) return state
    const editor = (active as HTMLElement & { __lexicalEditor?: LexicalEditor }).__lexicalEditor
    if (!editor) {
      // 结构标签的富文本编辑区不是 Lexical：直接读取浏览器格式命令的当前状态。
      const commandState = (command: string) => {
        try {
          return document.queryCommandState(command)
        } catch {
          return false
        }
      }
      return {
        bold: commandState('bold'),
        italic: commandState('italic'),
        underline: commandState('underline'),
        subscript: commandState('subscript'),
        superscript: commandState('superscript'),
      }
    }
    return editor.getEditorState().read(() => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) return state
      return {
        bold: selection.hasFormat('bold'),
        italic: selection.hasFormat('italic'),
        underline: selection.hasFormat('underline'),
        subscript: selection.hasFormat('subscript'),
        superscript: selection.hasFormat('superscript'),
      }
    })
  },

  insertTextSymbol(symbol: string) {
    const inline = inlineTextEditor()
    if (inline) {
      focusInlineTextEditor(inline)
      document.execCommand('insertText', false, symbol)
      window.dispatchEvent(new Event('moldesign:text-format-change'))
      return
    }
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !active.isContentEditable) throw new Error('先进入文本编辑，再插入符号。')
    const editor = (active as HTMLElement & { __lexicalEditor?: LexicalEditor }).__lexicalEditor
    if (!editor) throw new Error('当前文本编辑器不支持插入符号。')
    editor.update(() => {
      const selection = $getSelection()
      if ($isRangeSelection(selection)) selection.insertText(symbol)
    })
  },

  formatText(command: 'bold' | 'italic' | 'underline' | 'subscript' | 'superscript' | 'justifyLeft' | 'justifyCenter' | 'justifyRight' | 'justifyFull') {
    const inline = inlineTextEditor()
    if (inline) {
      focusInlineTextEditor(inline)
      if (command === 'subscript' || command === 'superscript') {
        prepareExclusiveScriptSelection(inline, command === 'subscript' ? 'sub' : 'sup')
      }
      document.execCommand(command)
      sanitizeScriptNesting(inline)
      window.dispatchEvent(new Event('moldesign:text-format-change'))
      return
    }
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !active.isContentEditable) {
      const alignments = { justifyLeft: 'left', justifyCenter: 'center', justifyRight: 'right', justifyFull: 'justify' } as const
      if (command in alignments) {
        const alignment = alignments[command as keyof typeof alignments]
        const selection = this.selection()
        const id = selection.texts?.[0]
        const editor = requireKetcher().editor
        const text = id !== undefined && selection.texts?.length === 1 ? editor.struct().texts.get(id) : undefined
        if (!text || id === undefined) return
        const doc = JSON.parse(text.content)
        if (doc.root.children.every((p: {format?: string; alignment?: string}) => (p.alignment ?? p.format) === alignment)) return
        for (const paragraph of doc.root.children) {
          paragraph.format = alignment
          paragraph.alignment = alignment === 'justify' ? undefined : alignment
        }
        editor.update(fromTextUpdating(editor.render.ctab, id, JSON.stringify(doc)))
        return
      }
      throw new Error('请先双击文本对象进入编辑状态，再设置字体与排列。')
    }
    const editor = (active as HTMLElement & { __lexicalEditor?: LexicalEditor }).__lexicalEditor
    if (!editor) throw new Error('当前文本编辑器不支持字体与排列命令。')
    const textState = this.getTextFormatState()
    if (command === 'subscript' && textState.superscript) editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'superscript')
    if (command === 'superscript' && textState.subscript) editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'subscript')
    if (command === 'justifyLeft' || command === 'justifyCenter' || command === 'justifyRight' || command === 'justifyFull') {
      const alignment = command === 'justifyLeft' ? 'left' : command === 'justifyCenter' ? 'center' : command === 'justifyRight' ? 'right' : 'justify'
      editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, alignment)
    } else {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, command)
    }
    requestAnimationFrame(() => window.dispatchEvent(new Event('moldesign:text-format-change')))
  },

  textEditSession(textId: number) {
    const editor = requireKetcher().editor
    const text = editor.struct().texts.get(textId)
    if (!text) throw new Error('找不到要编辑的文本对象。')
    const view = CoordinateTransformation.modelToView(text.position, editor.render)
    const bounds = editor.render.clientArea.getBoundingClientRect()
    const textContent = text.content
    return {
      text: textContent,
      html: lexicalTextHtml(textContent),
      clientX: bounds.left + view.x,
      clientY: bounds.top + view.y,
    }
  },

  paragraphAppearance() {
    const { render } = requireKetcher().editor
    return { font: render.options.font, size: Math.trunc(render.options.fontszInPx), zoom: render.options.zoom }
  },

  createTextAtClientPoint(clientX: number, clientY: number, value: string | { text: string; html: string }) {
    const editor = requireKetcher().editor
    const position = CoordinateTransformation.pageToModel({ clientX, clientY }, editor.render)
    const content = typeof value === 'string' ? plainTextContent(value) : htmlTextContent(value.html, value.text)
    editor.update(fromTextCreation(editor.render.ctab, content, position, [position]))
  },

  updateText(textId: number, value: { text: string; html: string }) {
    const editor = requireKetcher().editor
    editor.update(fromTextUpdating(editor.render.ctab, textId, htmlTextContent(value.html, value.text)))
  },

  applyTextStyle(property: 'font-family' | 'font-size' | 'color', value: string) {
    const inline = inlineTextEditor()
    const nextValue = property === 'font-family' ? fontWithFallback(value) : value
    if (inline) {
      focusInlineTextEditor(inline)
      // 结构标签编辑区不是 Lexical：直接给保存的字符范围套一层 span，避免焦点在工具栏控件上时 execCommand 丢选区。
      if (!(inline as HTMLElement & { __lexicalEditor?: LexicalEditor }).__lexicalEditor) {
        const range = inline.__moldTextRange
        if (range && !range.collapsed && inline.contains(range.commonAncestorContainer)) {
          const span = document.createElement('span')
          span.style.setProperty(property, nextValue)
          const fragment = range.extractContents()
          fragment.querySelectorAll<HTMLElement>('[style]').forEach(node => node.style.removeProperty(property))
          span.append(fragment)
          range.insertNode(span)
          const after = document.createRange()
          after.selectNodeContents(span)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(after)
          inline.__moldTextRange = after.cloneRange()
          window.dispatchEvent(new Event('moldesign:text-format-change'))
          return
        }
      }
      if (property === 'color') {
        document.execCommand('foreColor', false, value)
      } else if (property === 'font-family') {
        document.execCommand('fontName', false, nextValue)
      } else {
        document.execCommand('fontSize', false, '7')
        inline.querySelectorAll('font[size="7"]').forEach((font) => {
          const span = document.createElement('span')
          span.style.fontSize = nextValue
          span.innerHTML = font.innerHTML
          font.replaceWith(span)
        })
      }
      return
    }
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !active.isContentEditable) {
      throw new Error('请先双击文本对象进入编辑状态，再设置字体与排列。')
    }
    const editor = (active as HTMLElement & { __lexicalEditor?: LexicalEditor }).__lexicalEditor
    if (!editor) throw new Error('当前文本编辑器不支持字体与排列命令。')
    editor.update(() => {
      const selection = $getSelection()
      if ($isRangeSelection(selection)) $patchStyleText(selection, { [property]: nextValue })
    })
  },

  zoomIn() {
    requireAdapter().zoomIn()
  },

  zoomOut() {
    requireAdapter().zoomOut()
  },

  zoomReset() {
    requireAdapter().zoomReset()
  },

  getZoom(): number {
    return requireKetcher().editor.zoom()
  },

  onChange(handler: (payload?: unknown) => void) {
    const editor = requireKetcher().editor
    const subscription = editor.subscribe('change', handler)
    return () => {
      try {
        editor.unsubscribe('change', subscription)
      } catch (error) {
        console.warn('编辑器实例已销毁，跳过变更监听退订。', error)
      }
    }
  },
}
