import { arrangeObjects, type Arrangement } from '../../ketcher/editorAlignment'
import { editorService } from '../../ketcher/editorService'
import { normalizedSelection } from '../../ketcher/editorSelection'
import { getSelectedBrackets } from '../canvas/bracketSelection'
import { cloneBrackets, documentStore, markDirty } from './documentStore'
import { presentationHistorySnapshot } from './documentPresentation'

export function arrangeDocument(mode: Arrangement): void {
  const editor = editorService.get()
  if (!editor) throw new Error('编辑器尚未初始化')
  const selection = normalizedSelection(editorService.selection())
  const presentation = presentationHistorySnapshot()
  const before = { brackets: cloneBrackets(), presentation, selection, engine: false }
  const selected = new Set(getSelectedBrackets())
  const { action, moved } = arrangeObjects(editor, selection, before.brackets.filter((b) => selected.has(b.id)), mode)
  const engine = !action.isDummy(editor.editor.render.ctab)
  const brackets = before.brackets.map((b) => moved.get(b.id) ?? b)
  const bracketsChanged = brackets.some((bracket, index) => {
    const previous = before.brackets[index]
    return !previous || bracket.x1 !== previous.x1 || bracket.y1 !== previous.y1 || bracket.x2 !== previous.x2 || bracket.y2 !== previous.y2
  })
  if (!engine && !bracketsChanged) return
  before.engine = engine
  documentStore.performingHistory = true
  try {
    // 结构移动沿用引擎对象 ID 和撤销栈，应用历史只负责括号、呈现和选区。
    editor.editor.update(action)
    editor.editor.selection(selection)
    documentStore.bracketObjects = brackets
  } finally {
    documentStore.performingHistory = false
  }
  documentStore.history.record('composite', '排列对象', before, { brackets, presentation, selection, engine })
  markDirty(true)
}
