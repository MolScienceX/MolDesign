import { type BracketObject, type PlateObject, clonePlate, type EquipmentObject } from './graphics'
import type { MoldPluginData } from './mold/pluginData'
import type { DocumentHistoryEntry } from './documentHistory'
import { assertEditorBoundToActiveTab, documentStore, emit, reportError, syncDirty } from './documentStore'
import { applyPresentationHistorySnapshot, type PresentationHistorySnapshot } from './documentPresentation'
import { editorService } from '../../ketcher/editorService'
import type { Struct } from '../../ketcher'
import type { EntityRef } from '../../ketcher/editorAdapter'
import { emitShellEvent } from '../commands/shellEvents'
import { message } from '../../../../../shared/i18n'

function applyHistoryEntry(entry: DocumentHistoryEntry, redo: boolean): void {
  if (entry.kind === 'pluginData') {
    documentStore.pluginData = (redo ? entry.after : entry.before) as readonly MoldPluginData[]
    return
  }
  if (entry.kind === 'structure') {
    if (redo) editorService.redo()
    else editorService.undo()
    return
  }
  if (entry.kind === 'presentation') {
    applyPresentationHistorySnapshot((redo ? entry.after : entry.before) as PresentationHistorySnapshot)
    return
  }
  if (entry.kind === 'composite') {
    const snapshot = (redo ? entry.after : entry.before) as { struct?: Struct; projection?: Array<{ id: number; x: number; y: number }>; brackets: BracketObject[]; plates?: PlateObject[]; equipment?: EquipmentObject[]; presentation?: PresentationHistorySnapshot; selection?: EntityRef; engine?: boolean }
    const editor = editorService.get()?.editor
    if (!editor) throw new Error('编辑器尚未初始化，无法恢复排列操作。')
    if (snapshot.engine) {
      if (redo) editor.redo()
      else editor.undo()
    } else if (snapshot.projection) {
      editorService.restoreProjectedAtomPositions(snapshot.projection)
    } else if (snapshot.struct) {
      editor.struct(snapshot.struct.clone(), false)
    }
    if (snapshot.selection) editor.selection(snapshot.selection)
    documentStore.bracketObjects = snapshot.brackets.map((bracket) => ({ ...bracket }))
    if (snapshot.plates) documentStore.plateObjects = snapshot.plates.map((plate) => clonePlate(plate))
    if (snapshot.equipment) documentStore.equipmentObjects = snapshot.equipment.map((equipment) => ({ ...equipment }))
    if (snapshot.presentation) applyPresentationHistorySnapshot(snapshot.presentation)
    emit()
    return
  }
  if (entry.kind === 'equipment') {
    documentStore.equipmentObjects = ((redo ? entry.after : entry.before) as EquipmentObject[]).map((equipment) => ({ ...equipment }))
    emit()
    return
  }
  if (entry.kind === 'plates') {
    documentStore.plateObjects = ((redo ? entry.after : entry.before) as PlateObject[]).map((plate) => clonePlate(plate))
    emit()
    return
  }
  documentStore.bracketObjects = ((redo ? entry.after : entry.before) as BracketObject[]).map((bracket) => ({ ...bracket }))
  emit()
}

export function runDocumentHistory(direction: 'undo' | 'redo'): boolean {
  assertEditorBoundToActiveTab('撤销/重做')
  const next = direction === 'undo' ? documentStore.history.peekUndo() : documentStore.history.peekRedo()
  const nextSnapshot = next?.kind === 'composite'
    ? (direction === 'undo' ? next.before : next.after) as { engine?: boolean }
    : undefined
  if (next && (next.kind === 'structure' || nextSnapshot?.engine === true)) {
    const depth = direction === 'undo' ? editorService.structureUndoDepth() : editorService.structureRedoDepth()
    if (depth === 0) {
      if (direction === 'undo') documentStore.history.dropUndoBelow(next.id)
      else documentStore.history.clearRedo()
      documentStore.dirty = !documentStore.history.atSavePoint
      emitShellEvent('history:status', { message: message(direction === 'undo' ? 'history.undoLimit' : 'history.redoUnavailable') })
      void syncDirty().catch(reportError)
      return false
    }
  }
  const entry = direction === 'undo' ? documentStore.history.takeUndo() : documentStore.history.takeRedo()
  if (!entry) return false
  documentStore.performingHistory = true
  try {
    applyHistoryEntry(entry, direction === 'redo')
    documentStore.revision += 1
    if (documentStore.editorSessions.get(documentStore.activeTabId)) documentStore.editorSessions.bumpRevision(documentStore.activeTabId)
    if (direction === 'undo') documentStore.history.completeUndo(entry)
    else documentStore.history.completeRedo(entry)
    documentStore.dirty = !documentStore.history.atSavePoint
    emitShellEvent('history:status', { message: `${direction === 'undo' ? '已撤销' : '已重做'}：${entry.description}` })
    void syncDirty().catch(reportError)
    return true
  } catch (error) {
    if (direction === 'undo') documentStore.history.completeRedo(entry)
    else documentStore.history.completeUndo(entry)
    reportError(error)
    return false
  } finally {
    documentStore.performingHistory = false
  }
}
