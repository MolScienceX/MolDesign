import { editorService } from '../../ketcher/editorService'
import { assertEditorBoundToActiveTab, cloneBrackets, cloneEquipment, clonePlates, documentStore, emit, markDirty } from './documentStore'
import { applyPresentationHistorySnapshot, emptyColorOverrides, presentationHistorySnapshot } from './documentPresentation'
import type { BracketObject, EquipmentObject, PlateObject } from './graphics'

/** 清空当前画布；画布本来就空时返回 false。 */
export function clearCanvas(): boolean {
  assertEditorBoundToActiveTab('清空画布')
  const ketcher = editorService.get()
  if (!ketcher) throw new Error('编辑器尚未初始化')
  const editor = ketcher.editor
  if (editor.struct().isBlank() && documentStore.bracketObjects.length === 0 && documentStore.plateObjects.length === 0 && documentStore.equipmentObjects.length === 0) return false
  const before = { struct: editor.struct().clone(), brackets: cloneBrackets(), plates: clonePlates(), equipment: cloneEquipment(), presentation: presentationHistorySnapshot() }
  const after = { struct: editorService.emptyStruct(), brackets: [] as BracketObject[], plates: [] as PlateObject[], equipment: [] as EquipmentObject[], presentation: { overrides: emptyColorOverrides(), highlights: [] } }
  documentStore.performingHistory = true
  try {
    editor.struct(after.struct.clone(), false)
    documentStore.bracketObjects = []
    documentStore.plateObjects = []
    documentStore.equipmentObjects = []
    applyPresentationHistorySnapshot(after.presentation)
  } finally {
    documentStore.performingHistory = false
  }
  documentStore.history.record('composite', '清空画布', before, after)
  markDirty(true)
  emit()
  return true
}
