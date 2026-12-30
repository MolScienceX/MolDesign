import { restoreProjection } from '../../ketcher/sessionOperations'
import { localizedOpenDocumentFilters, type ChemicalExportFormat } from './chemicalFormats'
import { pathReference, type DocumentReference } from '../../platform/documents'
import { getPlatform, getDocumentFiles } from '../../platform'
import { editorService } from '../../ketcher/editorService'
import { assertEditorBoundToActiveTab, currentState, DocumentTargetOccupiedError, documentStore, emit, enqueueCommand, markDirty, reportCommandError, reportError, withSuppressedChanges, beginTransientPreview, endTransientPreview, type DocumentListener, type DocumentTargetConflictNotice } from './documentStore'
import { createDocumentTab, activateDocument, activateAdjacentDocument, activateOccupiedTarget, activateOleSession, closeActiveDocument, closeAllTabsCore, closeDocumentCore, closeOtherTabsCore, getDocumentFilePath, registerEditor, setOleSession } from './documentTabs'
import { openDocument, openDocumentReference, saveAllAndCloseCore } from './documentLifecycle'
import { createMoldContainer, createOleDocumentContainer, enqueueDocumentCopy, exportCopy, exportPlainMold, removePluginData, saveDocument, saveDocumentAs } from './documentPersistence'
import { adoptDefaultStyleForStartupDocument, setDocumentPresentation, setDocumentStyle, getDocumentStyle, getColorOverrides, getHighlights, setColorOverrides, setHighlight, fillRing, toggleBoldBonds, setAtomMark, setChargeAppearance, recordPerspectiveChange } from './documentPresentation'
import { addBracket, deleteBracket, getBrackets, updateBracket, addPlate, deletePlate, getPlates, updatePlate, addPlateSpot, movePlateSpot, deletePlateSpot, addEquipment, deleteEquipment, getEquipment, updateEquipment } from './documentGraphics'
import { NEW_EQUIPMENT_SCALE, PLATE_ASPECT_PRESETS, PLATE_MIN_DIMENSION, newPlateLanes, plateColumnsForAspect, type PlateAspectPreset, type PlateDragGeometry, type PlateObject, type EquipmentKind, type EquipmentObject } from './graphics'
import { EQUIPMENT_BY_KIND } from './equipmentCatalog'
import { runDocumentHistory } from './documentHistoryCoordinator'
import { clearCanvas } from './documentClear'
import { captureDocumentOrigin, isActiveDocumentOrigin, type DocumentOperationOrigin } from './documentFileTargets'

export type { DocumentState, DocumentTabInfo } from './documentStore'
export { withSuppressedChanges }

/** 将单稿文件操作绑定到调用时标签；出队时来源已切换或重建则安全退出，不在后来活动稿上执行。 */
function enqueueForDocumentOrigin(operation: (origin: DocumentOperationOrigin) => Promise<boolean>, context?: string): Promise<boolean> {
  const origin = captureDocumentOrigin()
  return enqueueCommand(async () => {
    if (!isActiveDocumentOrigin(origin)) return false
    try {
      return await operation(origin)
    } catch (error) {
      if (error instanceof DocumentTargetOccupiedError) {
        reportCommandError(error, context)
        return false
      }
      throw error
    }
  }, context)
}

function enqueueForDocumentCopy(operation: (origin: DocumentOperationOrigin) => Promise<boolean>): Promise<boolean> {
  const origin = captureDocumentOrigin()
  return enqueueDocumentCopy(async () => isActiveDocumentOrigin(origin) ? operation(origin) : false)
}

export const documentService = {
  configure(options: { onError: (message: string, conflict?: DocumentTargetConflictNotice) => void }) {
    documentStore.errorHandler = options.onError
    void adoptDefaultStyleForStartupDocument().catch(reportError)
    if (typeof getPlatform().store.getGridEnabled === 'function') {
      void getPlatform().store.getGridEnabled().then((enabled) => {
        documentStore.gridEnabled = enabled
        emit()
      }).catch(reportError)
    }
    emit()
  },

  getState: currentState,
  getDocumentRevision: () => documentStore.revision,
  beginTransientPreview,
  endTransientPreview,
  registerEditor,
  createDocumentTab,
  activateDocument,
  activateOccupiedTarget,
  activateOleSession,
  closeActiveDocument,
  getDocumentFilePath,
  // 批量关闭必须经 enqueueCommand：由外层独占 busy，core 内部不再自行 begin/end，
  // 这样与保存/打开等命令自然排队，也不会因 busy 互相拒绝。
  closeDocument: (id: string) => enqueueCommand(() => closeDocumentCore(id)),
  closeOtherTabs: (id: string) => enqueueCommand(async () => {
    const result = await closeOtherTabsCore(id)
    if (!result.ok && result.closedAny) reportError(new Error('已中止：部分标签已关闭，其余保持不变。'))
    return result.ok
  }),
  closeAllTabs: () => enqueueCommand(async () => {
    const result = await closeAllTabsCore()
    if (!result.ok && result.closedAny) reportError(new Error('已中止：部分标签已关闭，其余保持不变。'))
    return result.ok
  }),
  activateAdjacentDocument,
  setDocumentPresentation,
  setDocumentStyle,
  getDocumentStyle,
  getColorOverrides,
  getHighlights,
  setColorOverrides,
  setAtomMark,
  setChargeAppearance,
  setHighlight,
  fillRing,
  toggleBoldBonds,
  recordPerspectiveChange,

  /** 透视面板在切稿后只恢复发起标签里本次投影的坐标，不覆盖后来新增的原子/键。 */
  restoreProjectionOnTab(tabId: string, points: Array<{ id: number; x: number; y: number }>) {
    const session = documentStore.editorSessions.get(tabId)
    if (!session) return
    restoreProjection(session.adapter, points, reportError)
  },
  undo: () => runDocumentHistory('undo'),
  redo: () => runDocumentHistory('redo'),
  clearCanvas,
  getBrackets,
  addBracket,
  updateBracket,
  deleteBracket,
  getPlates,
  addPlate,
  getEquipment,
  addEquipment,
  updateEquipment,
  deleteEquipment,
  updatePlate,
  deletePlate,
  addPlateSpot,
  movePlateSpot,
  deletePlateSpot,

  addPlateAtClientPoint(
    clientX: number,
    clientY: number,
    expectedTabId = documentStore.activeTabId,
    preset: PlateAspectPreset = PLATE_ASPECT_PRESETS[0],
  ): boolean {
    if (documentStore.activeTabId !== expectedTabId) return false
    const editor = editorService.get()?.editor
    if (!editor) return false
    const point = editorService.clientPointToModel(clientX, clientY)
    const base: PlateObject = {
      id: crypto.randomUUID(),
      kind: 'tlc',
      x: point.x - preset.width / 2,
      y: point.y - preset.height / 2,
      width: preset.width,
      height: preset.height,
      columns: preset.columns,
    }
    addPlate({ ...base, lanes: newPlateLanes(base) })
    editorService.selectTool('select', 'rectangle')
    return true
  },

  plateDragGeometry(
    anchorX: number,
    anchorY: number,
    currentX: number,
    currentY: number,
    preset?: PlateAspectPreset | null,
  ): PlateDragGeometry | null {
    const editor = editorService.get()?.editor
    if (!editor) return null
    const current = editorService.clientPointToModel(currentX, currentY)
    const scale = editorService.modelToClientScale()
    if (preset) {
      const width = preset.width
      const height = preset.height
      return {
        x: current.x - width / 2,
        y: current.y - height / 2,
        width,
        height,
        columns: preset.columns,
        screenLeft: currentX - width * scale / 2,
        screenTop: currentY - height * scale / 2,
        screenWidth: width * scale,
        screenHeight: height * scale,
        sized: false,
      }
    }
    const anchor = editorService.clientPointToModel(anchorX, anchorY)
    const dx = current.x - anchor.x
    const dy = current.y - anchor.y
    const sized = Math.max(Math.abs(dx), Math.abs(dy)) >= 0.2
    if (!sized) {
      const width = PLATE_ASPECT_PRESETS[0].width
      const height = PLATE_ASPECT_PRESETS[0].height
      return {
        x: current.x - width / 2,
        y: current.y - height / 2,
        width,
        height,
        columns: 1,
        screenLeft: currentX - width * scale / 2,
        screenTop: currentY - height * scale / 2,
        screenWidth: width * scale,
        screenHeight: height * scale,
        sized: false,
      }
    }
    const width = Math.max(Math.abs(dx), PLATE_MIN_DIMENSION)
    const height = Math.max(Math.abs(dy), PLATE_MIN_DIMENSION)
    return {
      x: Math.min(anchor.x, current.x),
      y: Math.min(anchor.y, current.y),
      width,
      height,
      columns: plateColumnsForAspect(width, height),
      screenLeft: Math.min(anchorX, currentX),
      screenTop: Math.min(anchorY, currentY),
      screenWidth: width * scale,
      screenHeight: height * scale,
      sized: true,
    }
  },

  addPlateFromGeometry(geometry: PlateDragGeometry, expectedTabId = documentStore.activeTabId): boolean {
    if (documentStore.activeTabId !== expectedTabId) return false
    if (!editorService.get()?.editor) return false
    const base: PlateObject = {
      id: crypto.randomUUID(),
      kind: 'tlc',
      x: geometry.x,
      y: geometry.y,
      width: geometry.width,
      height: geometry.height,
      columns: geometry.columns,
    }
    addPlate({ ...base, lanes: newPlateLanes(base) })
    editorService.selectTool('select', 'rectangle')
    return true
  },

  addEquipmentAtClientPoint(kind: EquipmentKind, clientX: number, clientY: number, expectedTabId = documentStore.activeTabId): boolean {
    if (documentStore.activeTabId !== expectedTabId) return false
    const editor = editorService.get()?.editor
    if (!editor) return false
    const definition = EQUIPMENT_BY_KIND.get(kind)
    if (!definition) return false
    const point = editorService.clientPointToModel(clientX, clientY)
    const equipment: EquipmentObject = {
      id: crypto.randomUUID(),
      kind,
      x: point.x - definition.modelWidth * NEW_EQUIPMENT_SCALE / 2,
      y: point.y - definition.modelHeight * NEW_EQUIPMENT_SCALE / 2,
      scale: NEW_EQUIPMENT_SCALE,
      angle: 0,
    }
    addEquipment(equipment)
    editorService.selectTool('select', 'rectangle')
    return true
  },

  setGridEnabled(enabled: boolean) {
    documentStore.gridEnabled = enabled
    if (typeof getPlatform().store.setGridEnabled === 'function') {
      void getPlatform().store.setGridEnabled(enabled).catch(reportError)
    }
    emit()
  },

  withSuppressedChanges,
  setOleSession,

  subscribe(listener: DocumentListener) {
    documentStore.listeners.add(listener)
    listener(currentState())
    return () => {
      documentStore.listeners.delete(listener)
    }
  },

  markDirty,
  openDocument: () => enqueueCommand(() => openDocument(localizedOpenDocumentFilters()), '打开文件失败：无法识别或解析该文件，当前文档未被修改。'),

  openDocumentPath: (path: string): Promise<boolean> => documentService.openReference(pathReference(path)),
  openReference(ref: DocumentReference): Promise<boolean> {
    if (!editorService.get()) {
      documentStore.pendingOpenRefs.push(ref)
      return Promise.resolve(false)
    }
    return enqueueCommand(() => openDocumentReference(ref), '打开文件失败：无法识别或解析该文件，当前文档未被修改。')
  },
  async initialize() {
    const refs = documentStore.pendingOpenRefs.splice(0)
    for (const ref of refs) await documentService.openReference(ref)
  },
  share: () => enqueueCommand(async () => {
    const files = getDocumentFiles()
    if (!files.share) return false
    assertEditorBoundToActiveTab('分享')
    const name = documentStore.documentName.replace(/\.[^.]+$/, '') + '.mold'
    return files.share(name, { content: await createMoldContainer(), encoding: 'base64' })
  }),

  async clearRecentFiles() {
    await getPlatform().store.clearRecentFiles()
  },

  createOleDocumentContainer,
  save: () => enqueueForDocumentOrigin((origin) => saveDocument({ origin })),
  saveAs: () => enqueueForDocumentOrigin((origin) => saveDocumentAs('mold', false, origin)),
  hasPluginData: () => documentStore.pluginData.length > 0,
  exportPlainMold: () => enqueueForDocumentCopy((origin) => exportPlainMold(origin)),
  removePluginData: () => enqueueCommand(removePluginData),
  saveAllAndClose: () => enqueueCommand(saveAllAndCloseCore),
  // 导出为 .mold 等同于"保存为原生文档"：不能静默降级成 MOL。
  export: (format: 'mold' | ChemicalExportFormat) => format === 'mold'
    ? enqueueForDocumentCopy((origin) => saveDocument({ origin }))
    : enqueueForDocumentCopy((origin) => exportCopy(format, origin)),
}
