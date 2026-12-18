import { editorService } from '../../ketcher/editorService'
import { CoordinateTransformation, Vec2 } from '../../ketcher'
import { getSelectedBrackets, setSelectedBrackets } from '../canvas/bracketSelection'
import type { EntityRef } from '../../ketcher/editorAdapter'

export type ContextKind = 'selection' | 'atom' | 'bond' | 'text' | 'simpleObject' | 'image' | 'bracket' | 'blank'

export type HitResult =
  | { kind: 'atom' | 'bond' | 'text' | 'simpleObject' | 'image'; id: number; inSelection: boolean }
  | { kind: 'bracket'; id: string; inSelection: boolean }
  | { kind: 'selection'; inSelection: true }
  | { kind: 'blank'; inSelection: false }

export function contextHit(target: Element, event?: MouseEvent): HitResult {
  const selection = editorService.selection()
  if (event) {
    const textId = editorService.findTextId(event)
    if (textId !== null) return { kind: 'text', id: textId, inSelection: selection.texts?.includes(textId) === true }
  }
  // 括号是 MolDesign 自绘对象（字符串 UUID），必须在原子/键之前识别
  const bracketElement = target.closest('[data-bracket-id]')
  if (bracketElement) {
    const id = bracketElement.getAttribute('data-bracket-id') ?? ''
    return { kind: 'bracket', id, inSelection: getSelectedBrackets().includes(id) }
  }
  const cases: Array<[string, 'atom' | 'bond' | 'simpleObject' | 'image', keyof EntityRef, string]> = [
    ['[data-atom-id]', 'atom', 'atoms', 'data-atom-id'],
    ['[data-bondid]', 'bond', 'bonds', 'data-bondid'],
    ['[data-simple-object-id]', 'simpleObject', 'simpleObjects', 'data-simple-object-id'],
    ['[data-image-id]', 'image', 'images', 'data-image-id'],
  ]
  // 原子命中区的半径按字号取像素，键长较短时相邻原子的命中区会盖住整根键；原子与键之间按引擎的几何命中判定。
  if (event && target.closest('[data-atom-id], [data-bondid]')) {
    const item = editorService.findStructureItem(event)
    if (item) {
      const selected = item.kind === 'atom' ? selection.atoms : selection.bonds
      return { kind: item.kind, id: item.id, inSelection: selected?.includes(item.id) === true }
    }
  }
  for (const [selector, kind, selectionKey, attribute] of cases) {
    const element = target.closest(selector)
    if (!element) continue
    const id = Number(element.getAttribute(attribute))
    const selected = selection[selectionKey] as number[] | undefined
    return { kind, id, inSelection: selected?.includes(id) === true }
  }
  // 框选后在选区包围盒内（未精确压中键）右键，应给选区菜单而不是空白菜单
  if (event && insideSelectionBox(event)) return { kind: 'selection', inSelection: true }
  return { kind: 'blank', inSelection: false }
}

const SELECTION_BOX_TOLERANCE = 8

function insideSelectionBox(event: MouseEvent): boolean {
  if (!hasChemicalSelection()) return false
  const editor = editorService.get()?.editor
  if (!editor) return false
  const struct = editor.struct()
  const selection = editorService.selection()
  const points = (selection.atoms ?? []).flatMap((id) => {
    const atom = struct.atoms.get(id)
    return atom ? [atom.pp] : []
  })
  if (points.length === 0) return false
  const topLeft = CoordinateTransformation.modelToView(new Vec2(
    Math.min(...points.map((point) => point.x)),
    Math.min(...points.map((point) => point.y)),
  ), editor.render)
  const bottomRight = CoordinateTransformation.modelToView(new Vec2(
    Math.max(...points.map((point) => point.x)),
    Math.max(...points.map((point) => point.y)),
  ), editor.render)
  const rect = editor.render.clientArea.getBoundingClientRect()
  const x = event.clientX - rect.left
  const y = event.clientY - rect.top
  return x >= topLeft.x - SELECTION_BOX_TOLERANCE
    && x <= bottomRight.x + SELECTION_BOX_TOLERANCE
    && y >= topLeft.y - SELECTION_BOX_TOLERANCE
    && y <= bottomRight.y + SELECTION_BOX_TOLERANCE
}

export function selectExclusively(hit: HitResult): void {
  if (hit.kind === 'blank' || hit.kind === 'selection' || hit.inSelection) return
  if (hit.kind === 'bracket') {
    // 括号 id 是字符串 UUID，绝不能送进 Ketcher 的 number[] 选区
    setSelectedBrackets([hit.id])
    editorService.get()?.editor.selection(null)
    return
  }
  const selection: Record<string, number[]> = {}
  const key = hit.kind === 'atom' ? 'atoms' : hit.kind === 'bond' ? 'bonds' : `${hit.kind}s`
  selection[key] = [hit.id]
  editorService.get()?.editor.selection(selection)
}

function doubleClickEntity(selector: string): void {
  const target = [...document.querySelectorAll<SVGElement>(selector)]
    .find((element) => element.getClientRects().length > 0)
  if (!target) throw new Error('无法在画布中找到要编辑的对象。')
  const bounds = target.getBoundingClientRect()
  target.dispatchEvent(new MouseEvent('dblclick', {
    bubbles: true,
    cancelable: true,
    clientX: bounds.left + bounds.width / 2,
    clientY: bounds.top + bounds.height / 2,
    button: 0,
  }))
}

// 原生"原子属性…"靠合成 dblclick 打开；标记期间 App 的原子标签编辑要让路
let nativeAtomPropsDispatch = false

export function isNativeAtomPropsDispatch(): boolean {
  return nativeAtomPropsDispatch
}

export function openAtomProps(atomId: number): void {
  nativeAtomPropsDispatch = true
  try {
    doubleClickEntity(`[data-atom-id="${atomId}"]`)
  } finally {
    // 合成事件同步分发，finally 立即恢复即可
    nativeAtomPropsDispatch = false
  }
}

export function openBondProps(bondId: number): void {
  doubleClickEntity(`[data-bondid="${bondId}"]`)
}

export function editText(textId: number): void {
  const session = editorService.textEditSession(textId)
  const target = document.elementFromPoint(session.clientX, session.clientY)
  if (!target) throw new Error('无法在画布中找到要编辑的文本对象。')
  target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: session.clientX, clientY: session.clientY, button: 0 }))
}

export function deleteSelection(): void {
  const editor = editorService.get()?.editor
  editor?.focusCliparea()
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Delete', code: 'Delete', bubbles: true, cancelable: true,
  }))
}

export function hasChemicalSelection(): boolean {
  const selection = editorService.selection()
  return (selection.atoms?.length ?? 0) > 0 || (selection.bonds?.length ?? 0) > 0
}
