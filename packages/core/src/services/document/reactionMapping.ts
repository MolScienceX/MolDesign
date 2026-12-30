import { matchesInstance } from '../../ketcher/sessionOperations'
import { editorService } from '../../ketcher/editorService'
import { documentStore } from './documentStore'

function reactionTarget() {
  const { activeTabId, documentId, revision, history } = documentStore
  const editor = editorService.get()
  const session = documentStore.editorSessions.get(activeTabId)
  if (!editor) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  if (!session || !matchesInstance(session.adapter, editor) || documentStore.boundEditorTabId !== activeTabId) {
    throw new Error('编辑器会话尚未就绪，请稍后重试。')
  }
  const sessionRevision = session.revision
  return () => documentStore.activeTabId === activeTabId && documentStore.boundEditorTabId === activeTabId &&
    (documentId === null || documentStore.documentId === documentId) && documentStore.history === history &&
    documentStore.revision === revision && editorService.get() === editor &&
    documentStore.editorSessions.isRevisionCurrent(session, sessionRevision)
}

function requireSingleReaction() {
  const editor = editorService.get()
  if (!editor) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  const struct = editor.editor.struct()
  const arrows = struct.rxnArrows.size + struct.multitailArrows.size
  if (arrows === 0) throw new Error('请先绘制一条反应箭头，再执行原子映射。')
  if (arrows > 1) throw new Error('检测到多条反应，请将要映射的单条反应复制到新画布后再试。')
  if (struct.rxnArrows.size === 0) throw new Error('请使用一条普通反应箭头进行原子映射。')
}

export function startReactionMappingTool(tool: 'reactionmap' | 'reactionunmap'): boolean {
  requireSingleReaction()
  editorService.selectTool(tool)
  window.dispatchEvent(new CustomEvent('moldesign:tool-error', {
    detail: tool === 'reactionmap'
      ? '请从反应物原子拖动到生成物中的对应原子。'
      : '请点击要取消编号的原子，将同时移除两侧对应编号。',
  }))
  return true
}

export async function applyReactionMapping(mode: 'keep' | 'clear'): Promise<boolean> {
  requireSingleReaction()
  const current = reactionTarget()
  const ket = await editorService.automapReaction(mode)
  if (!current()) return false
  editorService.commitReactionMapping(ket)
  return true
}
