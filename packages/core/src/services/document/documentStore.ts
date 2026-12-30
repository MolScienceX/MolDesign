import { EditorSessionRegistry } from '../../ketcher/EditorSession'
import type { Ketcher } from '../../ketcher'
import { getPlatform } from '../../platform'
import { builtInDocumentStyle, type DocumentStyle } from '../../../../../shared/preferences'
import type { ColorOverrideMap, HighlightData } from '../../ketcher/editorAdapter'
import { type BracketObject, type PlateObject, clonePlate, type EquipmentObject } from './graphics'
import { DEFAULT_SAVE_FORMAT, type SaveDocumentFormat } from './chemicalFormats'
import { PRODUCT_FULL_NAME } from '../../../../../shared/branding'
import { message } from '../../../../../shared/i18n'
import { DocumentHistory } from './documentHistory'
import { isDraftSaveFailed } from './draftSaveNotice'
import type { MoldPluginData } from './mold/pluginData'
import { localizeEditorMessage } from '../../ketcher/editorLocalization'
import { editorService } from '../../ketcher/editorService'

import type { DocumentReference } from '../../platform/documents'

export interface DocumentTabInfo {
  id: string
  name: string
  dirty: boolean
  /** 当前打开实例最近一次真实草稿写入失败，存上后自动消失；按标签各自显示。 */
  draftSaveFailed?: boolean
}

export interface DocumentState {
  filePath: string | null
  documentName: string
  dirty: boolean
  busy: boolean
  activeTabId: string
  tabs: DocumentTabInfo[]
  grid: boolean
  brackets: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
}

export interface DocumentSnapshot {
  documentRef?: DocumentReference | null
  id: string
  draftId: string
  filePath: string | null
  documentName: string
  documentFormat: SaveDocumentFormat
  dirty: boolean
  revision: number
  oleSessionId: string | null
  documentId: string | null
  created: string | null
  pluginData: readonly MoldPluginData[]
  recoverySource: DocumentReference | string | null
  style: DocumentStyle
  colorOverrides: ColorOverrideMap
  highlights: HighlightData[]
  brackets: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
  history: DocumentHistory
}

export type DocumentListener = (state: DocumentState) => void

/** 写入前确认的目标占用：保留原始目标引用和占用标签，供可操作提示再次核对。 */
export interface DocumentTargetConflictNotice {
  target: DocumentReference
  holderTabId: string
}

/** 写入前已确认的他标签占用，供保存处理和通知识别。 */
export class DocumentTargetOccupiedError extends Error {
  readonly target: DocumentReference
  readonly targetName: string
  readonly holderTabId: string

  constructor(target: DocumentReference, holderTabId: string) {
    super(message(
      'document.targetOccupied',
      '{name} 正在另一个标签里编辑，不能覆盖。请先关闭那个标签，或换一个文件名。',
    ).replace('{name}', () => target.displayName))
    this.name = 'DocumentTargetOccupiedError'
    this.target = target
    this.targetName = target.displayName
    this.holderTabId = holderTabId
  }
}

export const documentStore = {
  listeners: new Set<DocumentListener>(),
  snapshots: new Map<string, DocumentSnapshot>(),
  tabOrder: ['tab-1'],
  editorSessions: new EditorSessionRegistry<{ ketcher: Ketcher; container: HTMLElement }>(),
  editorChangeCleanups: new Map<string, () => void>(),
  activeTabId: 'tab-1',
  draftId: crypto.randomUUID() as string,
  /** 当前 editorService 单例实际绑定的标签；由 documentTabs 维护，保存/撤销前必须先断言。 */
  boundEditorTabId: null as string | null,
  filePath: null as string | null,
  documentRef: null as DocumentReference | null,
  documentName: '未命名',
  documentFormat: DEFAULT_SAVE_FORMAT as SaveDocumentFormat,
  dirty: false,
  busy: false,
  revision: 0,
  suppressChanges: 0,
  transientPreview: 0,
  errorHandler: (_message: string, _conflict?: DocumentTargetConflictNotice): void => undefined,
  pendingOpenRefs: [] as DocumentReference[],
  oleSessionId: null as string | null,
  documentId: null as string | null,
  created: null as string | null,
  pluginData: [] as readonly MoldPluginData[],
  recoverySource: null as DocumentReference | string | null,
  documentStyle: builtInDocumentStyle(),
  /** 新图稿的样式：最近一次读到的用户默认；没有用户默认时是内置的 ACS 1996。 */
  newDocumentStyle: builtInDocumentStyle(),
  colorOverrides: { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} } as ColorOverrideMap,
  highlightData: [] as HighlightData[],
  gridEnabled: false,
  bracketObjects: [] as BracketObject[],
  plateObjects: [] as PlateObject[],
  equipmentObjects: [] as EquipmentObject[],
  history: new DocumentHistory(),
  performingHistory: false,
}

export function cloneBrackets(): BracketObject[] {
  return documentStore.bracketObjects.map((bracket) => ({ ...bracket }))
}

export function clonePlates(): PlateObject[] {
  return documentStore.plateObjects.map((plate) => clonePlate(plate))
}

export function cloneEquipment(): EquipmentObject[] {
  return documentStore.equipmentObjects.map((equipment) => ({ ...equipment }))
}

/**
 * 保存、另存、撤销等直接操作画布的入口必须先断言绑定一致。
 * 绑定错位意味着后续 editorService 调用会作用到另一个标签的画布，属于数据损坏级状态。
 */
export function assertEditorBoundToActiveTab(operation: string): void {
  if (documentStore.boundEditorTabId !== documentStore.activeTabId) {
    throw new Error(`${operation}已中止：编辑器绑定状态异常，请切换标签后重试。`)
  }
}

export async function waitForActiveEditor(tabId: string): Promise<void> {
  if (documentStore.activeTabId === tabId && documentStore.boundEditorTabId === tabId) return

  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout)
      documentStore.listeners.delete(check)
      if (error) reject(error)
      else resolve()
    }
    const check = () => {
      if (documentStore.activeTabId !== tabId) {
        finish(new Error('活动标签已更改，请重新打开文件。'))
      } else if (documentStore.boundEditorTabId === tabId) {
        finish()
      }
    }
    const timeout = setTimeout(() => finish(new Error('编辑器尚未就绪，请稍后重新打开文件。')), 15_000)
    documentStore.listeners.add(check)
    check()
  })
}

export function currentSnapshot(): DocumentSnapshot {
  return {
    id: documentStore.activeTabId,
    draftId: documentStore.draftId,
    filePath: documentStore.filePath,
    documentName: documentStore.documentName,
    documentFormat: documentStore.documentFormat,
    documentRef: documentStore.documentRef,
    dirty: documentStore.dirty,
    revision: documentStore.revision,
    oleSessionId: documentStore.oleSessionId,
    documentId: documentStore.documentId,
    created: documentStore.created,
    pluginData: documentStore.pluginData,
    recoverySource: documentStore.recoverySource,
    style: { ...documentStore.documentStyle },
    colorOverrides: {
      mol: documentStore.colorOverrides.mol,
      ...(documentStore.colorOverrides.atomLabels && { atomLabels: { ...documentStore.colorOverrides.atomLabels } }),
      atoms: { ...documentStore.colorOverrides.atoms },
      bonds: { ...documentStore.colorOverrides.bonds },
      bondWidths: { ...documentStore.colorOverrides.bondWidths },
    },
    highlights: documentStore.highlightData.map((highlight) => ({
      atoms: highlight.atoms ? [...highlight.atoms] : undefined,
      bonds: highlight.bonds ? [...highlight.bonds] : undefined,
      color: highlight.color,
      kind: highlight.kind,
    })),
    brackets: cloneBrackets(),
    plates: clonePlates(),
    equipment: cloneEquipment(),
    history: documentStore.history,
  }
}

export function resetDocumentIdentity(): void {
  documentStore.documentId = null
  documentStore.created = null
}

export function resetActiveDocument(id: string): void {
  documentStore.activeTabId = id
  documentStore.draftId = crypto.randomUUID()
  documentStore.filePath = null
  documentStore.documentRef = null
  documentStore.pluginData = []
  documentStore.recoverySource = null
  documentStore.documentName = '未命名'
  documentStore.documentFormat = DEFAULT_SAVE_FORMAT
  documentStore.dirty = false
  documentStore.revision = 0
  documentStore.suppressChanges = 0
  documentStore.oleSessionId = null
  documentStore.documentStyle = { ...documentStore.newDocumentStyle }
  documentStore.colorOverrides = { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }
  documentStore.highlightData = []
  documentStore.bracketObjects = []
  documentStore.plateObjects = []
  documentStore.equipmentObjects = []
  documentStore.history = new DocumentHistory()
  resetDocumentIdentity()
}

export function restoreSnapshot(snapshot: DocumentSnapshot): void {
  documentStore.snapshots.delete(snapshot.id)
  documentStore.activeTabId = snapshot.id
  documentStore.draftId = snapshot.draftId
  documentStore.filePath = snapshot.filePath
  documentStore.documentRef = snapshot.documentRef ?? null
  documentStore.documentName = snapshot.documentName
  documentStore.documentFormat = snapshot.documentFormat
  documentStore.dirty = snapshot.dirty
  documentStore.revision = snapshot.revision
  documentStore.history = snapshot.history
  documentStore.suppressChanges = 0
  documentStore.oleSessionId = snapshot.oleSessionId
  documentStore.documentId = snapshot.documentId
  documentStore.created = snapshot.created
  documentStore.pluginData = snapshot.pluginData
  documentStore.recoverySource = snapshot.recoverySource
  documentStore.documentStyle = { ...snapshot.style }
  documentStore.colorOverrides = {
    mol: snapshot.colorOverrides.mol,
      ...(snapshot.colorOverrides.atomLabels && { atomLabels: { ...snapshot.colorOverrides.atomLabels } }),
    atoms: { ...snapshot.colorOverrides.atoms },
    bonds: { ...snapshot.colorOverrides.bonds },
    bondWidths: { ...snapshot.colorOverrides.bondWidths },
  }
  documentStore.highlightData = [...snapshot.highlights]
  documentStore.bracketObjects = snapshot.brackets.map((bracket) => ({ ...bracket }))
  documentStore.plateObjects = (snapshot.plates ?? []).map((plate) => clonePlate(plate))
  documentStore.equipmentObjects = (snapshot.equipment ?? []).map((equipment) => ({ ...equipment }))
}

export function currentState(): DocumentState {
  const tabs = documentStore.tabOrder.map((id) => {
    const snapshot = id === documentStore.activeTabId ? currentSnapshot() : documentStore.snapshots.get(id)
    return snapshot
      ? {
          id,
          name: snapshot.documentName,
          dirty: snapshot.dirty,
          ...(isDraftSaveFailed(snapshot.draftId) ? { draftSaveFailed: true } : {}),
        }
      : { id, name: '未命名', dirty: false }
  })
  return {
    filePath: documentStore.filePath,
    documentName: documentStore.documentName,
    dirty: documentStore.dirty,
    busy: documentStore.busy,
    activeTabId: documentStore.activeTabId,
    tabs,
    grid: documentStore.gridEnabled,
    brackets: cloneBrackets(),
    plates: clonePlates(),
    equipment: cloneEquipment(),
  }
}

export function fileName(path: string | null): string {
  if (!path) return '未命名'
  return path.split(/[\\/]/).pop() || '未命名'
}

export function emit(): void {
  const displayName = documentStore.documentName === '未命名' ? message('document.untitled') : documentStore.documentName
  document.title = `${documentStore.dirty ? '*' : ''}${displayName} - ${PRODUCT_FULL_NAME}`
  documentStore.listeners.forEach((listener) => listener(currentState()))
}

/** 透视预览等临时画面：不记历史、不置脏，取消时只回滚临时坐标。 */
export function beginTransientPreview(): void {
  documentStore.transientPreview += 1
}

export function endTransientPreview(): void {
  documentStore.transientPreview = Math.max(0, documentStore.transientPreview - 1)
}

export function hasUnsavedDocuments(): boolean {
  return documentStore.dirty || [...documentStore.snapshots.entries()].some(([id, snapshot]) => id !== documentStore.activeTabId && snapshot.dirty)
}

export async function syncDirty(forceDirty = false): Promise<void> {
  emit()
  await getPlatform().window.setDirty(forceDirty || hasUnsavedDocuments())
}

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '')
}

export function reportError(error: unknown): void {
  documentStore.errorHandler(localizeEditorMessage(errorMessage(error)))
}

export function reportCommandError(error: unknown, context?: string): void {
  if (error instanceof DocumentTargetOccupiedError) {
    documentStore.errorHandler(error.message, { target: error.target, holderTabId: error.holderTabId })
    return
  }
  documentStore.errorHandler(context ?? `文档操作失败：${localizeEditorMessage(errorMessage(error))}`)
}

export async function withSuppressedChanges<T>(operation: () => Promise<T>): Promise<T> {
  documentStore.suppressChanges += 1
  try {
    return await operation()
  } finally {
    documentStore.suppressChanges -= 1
  }
}

export function updatePluginData(groups: readonly MoldPluginData[], description: string): void {
  documentStore.history.record('pluginData', description, documentStore.pluginData, groups)
  documentStore.pluginData = groups
  markDirty(true)
}

export function markDirty(tracked = false): void {
  if (documentStore.suppressChanges > 0) return
  if (!tracked && !documentStore.performingHistory) documentStore.history.invalidateSavePoint()
  if (documentStore.editorSessions.get(documentStore.activeTabId)) documentStore.editorSessions.bumpRevision(documentStore.activeTabId)
  documentStore.revision += 1
  documentStore.dirty = true
  void syncDirty().catch(reportError)
}

async function performOperation(operation: () => Promise<boolean>, context?: string): Promise<boolean> {
  documentStore.busy = true
  emit()
  try {
    return await operation()
  } catch (error) {
    reportCommandError(error, context)
    try {
      await syncDirty(true)
    } catch (syncError) {
      reportError(syncError)
    }
    return false
  } finally {
    documentStore.busy = false
    emit()
  }
}

let commandQueue: Promise<void> = Promise.resolve()

export function enqueueCommand(operation: () => Promise<boolean>, context?: string): Promise<boolean> {
  const result = commandQueue.then(() => performOperation(operation, context))
  commandQueue = result.then(() => undefined, () => undefined)
  return result
}
