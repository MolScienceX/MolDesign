import { bindInstance, matchesInstance } from '../../ketcher/sessionOperations'
import { DocumentHistory } from './documentHistory'
import { getActiveAutosave } from './autosave'
import type { Ketcher } from '../../ketcher'
import { OLE_DOCUMENT_NAME } from '../../../../../shared/branding'
import { message } from '../../../../../shared/i18n'
import { editorService } from '../../ketcher/editorService'
import { applyDocumentPresentation, defaultDocumentStyle, getColorOverrides, setColorOverrides } from './documentPresentation'
import { confirmUnsaved, detachOleSession } from './documentPersistence'
import { currentSnapshot, documentStore, emit, enqueueCommand, markDirty, reportError, resetActiveDocument, restoreSnapshot, syncDirty, type DocumentSnapshot } from './documentStore'
import { forgetDraftSaveNotice } from './draftSaveNotice'
import { DEFAULT_SAVE_FORMAT } from './chemicalFormats'
import { captureDocumentOrigin, findBoundDocumentTab, isActiveDocumentOrigin, isDocumentEditorCurrent, type DocumentOperationOrigin } from './documentFileTargets'
import { forgetRetainedDraft } from './retainedDrafts'
import { emitShellEvent } from '../commands/shellEvents'
import type { DocumentReference } from '../../platform/documents'

/**
 * 把 editorService 单例绑定到指定标签。所有切换绑定的动作都必须走这里，
 * 以便 documentStore.boundEditorTabId 始终反映"当前编辑器是谁的画布"。
 */
function bindEditor(tabId: string, instance: { ketcher: Ketcher; container: HTMLElement }): void {
  const prior = documentStore.boundEditorTabId
  if (prior && prior !== tabId && documentStore.editorSessions.get(prior)) documentStore.editorSessions.suspend(prior)
  documentStore.editorSessions.activate(tabId)
  bindInstance(instance)
  documentStore.boundEditorTabId = tabId
}

export { assertEditorBoundToActiveTab } from './documentStore'

export function registerEditor(tabId: string, ketcher: Ketcher, container: HTMLElement): void {
  if (!documentStore.tabOrder.includes(tabId)) return
  const previous = documentStore.editorSessions.get(tabId)?.adapter
  const unchanged = matchesInstance(previous, ketcher, container)
  if (!unchanged) {
    documentStore.editorChangeCleanups.get(tabId)?.()
    documentStore.editorSessions.dispose(tabId)
    documentStore.editorSessions.mount(tabId, { ketcher, container })
    let knownBondIds = new Set(ketcher.editor.struct().bonds.keys())
    const subscription = ketcher.editor.subscribe('change', (payload: unknown) => {
      const currentBondIds = new Set(ketcher.editor.struct().bonds.keys())
      if (!documentStore.dirty && !documentStore.filePath && !documentStore.documentRef && ketcher.editor.struct().isBlank()) {
        knownBondIds = currentBondIds
        ketcher.editor.clearHistory()
        if (tabId === documentStore.activeTabId) documentStore.history.clear()
        return
      }
      if (!documentStore.performingHistory && tabId === documentStore.activeTabId && editorService.currentToolId() === 'bond.bold') {
        const added = [...currentBondIds].filter((id) => !knownBondIds.has(id))
        if (added.length > 0) {
          const overrides = getColorOverrides()
          const bondWidths = { ...overrides.bondWidths }
          added.forEach((id) => { bondWidths[id] = 3.2 })
          setColorOverrides({ ...overrides, bondWidths }, '绘制粗键')
        }
      }
      knownBondIds = currentBondIds
      const transient = documentStore.transientPreview > 0
      if (payload !== 'force' && tabId === documentStore.activeTabId && !transient && !documentStore.performingHistory && documentStore.suppressChanges === 0 && !editorService.isStructureHistorySuppressed()) documentStore.history.record('structure', '结构编辑')
      if (payload !== 'force' && tabId === documentStore.activeTabId && !transient) markDirty(true)
      if (tabId === documentStore.activeTabId) window.dispatchEvent(new Event('moldesign:selection-change'))
    })
    documentStore.editorChangeCleanups.set(tabId, () => {
      try { ketcher.editor.unsubscribe('change', subscription) } catch { /* 实例已由 Ketcher 销毁。 */ }
    })
  }
  if (tabId === documentStore.activeTabId && !unchanged) {
    bindEditor(tabId, { ketcher, container })
    applyDocumentPresentation()
    emit()
  } else if (tabId === documentStore.activeTabId) {
    // 同一实例重复回调：绑定本来就指向它，这里只做幂等修复，避免重复重置工具与样式。
    documentStore.boundEditorTabId = tabId
  }
}

function fallbackSnapshot(id: string): DocumentSnapshot {
  console.warn(`标签 ${id} 缺少快照，已使用空文档恢复。`)
  documentStore.errorHandler('标签状态缺失，已安全恢复为空白文档。')
  return {
    id, draftId: crypto.randomUUID(), filePath: null, documentName: '未命名', documentFormat: DEFAULT_SAVE_FORMAT, dirty: false,
    revision: 0, oleSessionId: null, documentId: null, created: null, pluginData: [], recoverySource: null,
    style: { ...documentStore.newDocumentStyle }, colorOverrides: { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} },
    highlights: [], brackets: [], history: new DocumentHistory(),
  }
}

async function saveDraftBeforeSwitch(): Promise<void> {
  try {
    await getActiveAutosave()?.flush('tab-switch')
  } catch {
    // 草稿写入失败不能阻止切换标签。
  }
}

/** 不检查 busy：只能在命令队列内（enqueueCommand 的回调里）调用。超过 10 个标签时报错并返回 null。 */
export async function createDocumentTabCore(): Promise<string | null> {
  if (documentStore.tabOrder.length >= 10) {
    documentStore.errorHandler('最多同时打开 10 个标签页，请先关闭不需要的标签。')
    return null
  }
  await saveDraftBeforeSwitch()
  documentStore.snapshots.set(documentStore.activeTabId, currentSnapshot())
  const id = `tab-${crypto.randomUUID()}`
  documentStore.tabOrder.push(id)
  const prior = documentStore.boundEditorTabId
  if (prior && documentStore.editorSessions.get(prior)) documentStore.editorSessions.suspend(prior)
  resetActiveDocument(id)
  documentStore.snapshots.set(id, currentSnapshot())
  documentStore.documentStyle = await defaultDocumentStyle()
  documentStore.snapshots.set(id, currentSnapshot())
  return id
}

/** 活动标签是否为空白标签。 */
export function isPristineActiveTab(): boolean {
  return !documentStore.dirty && !documentStore.documentRef && !documentStore.filePath && !documentStore.oleSessionId &&
    documentStore.pluginData.length === 0 && documentStore.bracketObjects.length === 0 &&
    Boolean(editorService.get()?.editor.struct().isBlank())
}

/** 返回已打开该引用的标签 ID；没有则返回 null。 */
export function findTabByReference(ref: DocumentReference): string | null {
  return findBoundDocumentTab(ref)
}

export async function createDocumentTab(): Promise<string | null> {
  if (documentStore.busy) return null
  let created: string | null = null
  await enqueueCommand(async () => {
    created = await createDocumentTabCore()
    await syncDirty()
    return created !== null
  })
  return created
}

export async function activateDocumentCore(id: string): Promise<boolean> {
  if (id === documentStore.activeTabId) return true
  if (!documentStore.tabOrder.includes(id)) return false
  // 先查实例、后换快照：没有活动编辑器的标签绝不能成为 activeTabId，
  // 否则后续保存会把上一个标签的画布写进这个标签的路径。
  const instance = documentStore.editorSessions.get(id)?.adapter
  if (!instance) {
    documentStore.errorHandler('标签编辑器未就绪，无法切换。')
    return false
  }
  await saveDraftBeforeSwitch()
  documentStore.snapshots.set(documentStore.activeTabId, currentSnapshot())
  restoreSnapshot(documentStore.snapshots.get(id) ?? fallbackSnapshot(id))
  bindEditor(id, instance)
  applyDocumentPresentation()
  return true
}

export async function activateDocument(id: string): Promise<boolean> {
  if (documentStore.busy || id === documentStore.activeTabId || !documentStore.tabOrder.includes(id)) return false
  return enqueueCommand(async () => {
    const activated = await activateDocumentCore(id)
    await syncDirty()
    return activated
  })
}

/**
 * 只处理占用提示里的“切到该标签”。点击时再次从当前标签状态确认目标仍由原持有标签占用；
 * 排队期间标签关闭、改绑或换了占用者都不会跳到别的标签，也不会重放保存或重新授权写入。
 */
export async function activateOccupiedTarget(target: DocumentReference, holderTabId: string): Promise<boolean> {
  return enqueueCommand(async () => {
    if (findBoundDocumentTab(target) !== holderTabId) return false
    const activated = await activateDocumentCore(holderTabId)
    await syncDirty()
    return activated
  })
}

export async function activateOleSession(sessionId: string): Promise<boolean> {
  if (documentStore.oleSessionId === sessionId) return true
  for (const snapshot of documentStore.snapshots.values()) {
    if (snapshot.oleSessionId === sessionId) return activateDocument(snapshot.id)
  }
  if (!documentStore.oleSessionId && !documentStore.dirty && !documentStore.filePath && !documentStore.documentRef) return true
  return Boolean(await createDocumentTab())
}

export async function closeActiveDocumentCore(expected?: DocumentOperationOrigin): Promise<boolean> {
  const confirmed = await confirmUnsaved()
  if (!confirmed || (expected && !isActiveDocumentOrigin(expected))) {
    await syncDirty()
    return false
  }
  await detachOleSession()
  if (documentStore.tabOrder.length === 1) await defaultDocumentStyle()
  if (confirmed !== true && (!isActiveDocumentOrigin(confirmed) || !isDocumentEditorCurrent(confirmed) ||
    confirmed.revision !== documentStore.revision || documentStore.boundEditorTabId !== confirmed.tabId)) {
    emitShellEvent('document:notice', { message: message('retained.draftChanged') })
    await syncDirty()
    return false
  }
  const closingIndex = documentStore.tabOrder.indexOf(documentStore.activeTabId)
  const closingDraftId = documentStore.draftId
  void getActiveAutosave()?.removeDraft(closingDraftId).catch(reportError)
  documentStore.snapshots.delete(documentStore.activeTabId)
  documentStore.editorChangeCleanups.get(documentStore.activeTabId)?.()
  documentStore.editorChangeCleanups.delete(documentStore.activeTabId)
  documentStore.editorSessions.dispose(documentStore.activeTabId)
  documentStore.tabOrder.splice(closingIndex, 1)
  if (documentStore.tabOrder.length === 0) {
    const id = `tab-${crypto.randomUUID()}`
    resetActiveDocument(id)
    documentStore.tabOrder.push(id)
    documentStore.snapshots.set(id, currentSnapshot())
  } else {
    const nextId = documentStore.tabOrder[Math.min(closingIndex, documentStore.tabOrder.length - 1)]
    restoreSnapshot(documentStore.snapshots.get(nextId) ?? fallbackSnapshot(nextId))
    const instance = documentStore.editorSessions.get(nextId)?.adapter
    if (instance) {
      bindEditor(nextId, instance)
      applyDocumentPresentation()
    }
  }
  forgetDraftSaveNotice(closingDraftId)
  forgetRetainedDraft(closingDraftId)
  await syncDirty()
  return true
}

export async function closeActiveDocument(): Promise<boolean> {
  if (documentStore.busy) return false
  const origin = captureDocumentOrigin()
  return enqueueCommand(async () => {
    // 连续两次 Ctrl+W 都可能在 busy 置位前入队；第二个任务不得关掉第一份关闭后切换出来的稿。
    if (!isActiveDocumentOrigin(origin)) {
      await syncDirty()
      return false
    }
    return closeActiveDocumentCore(origin)
  })
}

/** 关闭指定标签；非活动标签先激活再关（不依赖"只能关当前标签"）。 */
export async function closeDocumentCore(id: string): Promise<boolean> {
  if (!documentStore.tabOrder.includes(id)) return true
  if (id !== documentStore.activeTabId && !await activateDocumentCore(id)) return false
  return closeActiveDocumentCore()
}

/** 关闭其他标签，目标标签最终保持活动。返回 false 表示被未保存确认取消。 */
export async function closeOtherTabsCore(id: string): Promise<{ ok: boolean; closedAny: boolean }> {
  if (!documentStore.tabOrder.includes(id)) return { ok: false, closedAny: false }
  if (id !== documentStore.activeTabId && !await activateDocumentCore(id)) return { ok: false, closedAny: false }
  const others = [...documentStore.tabOrder].filter((tabId) => tabId !== id)
  let closedAny = false
  try {
    for (const tabId of others) {
      // 取消前已关闭的标签保持关闭；目标若在过程中消失则立即停止，避免误关新空白
      if (!documentStore.tabOrder.includes(tabId)) continue
      if (!await closeDocumentCore(tabId)) return { ok: false, closedAny }
      closedAny = true
    }
    return { ok: true, closedAny }
  } finally {
    // 正常完成时这里通常已是目标；取消/异常时 other 可能抢占 active，必须恢复目标 active。
    if (documentStore.tabOrder.includes(id) && documentStore.activeTabId !== id) {
      await activateDocumentCore(id)
    }
  }
}

/** 关闭全部标签；全部关完后会自动留下一个空白标签，不会被再次关闭。 */
export async function closeAllTabsCore(): Promise<{ ok: boolean; closedAny: boolean }> {
  const original = [...documentStore.tabOrder]
  let closedAny = false
  for (const tabId of original) {
    if (!documentStore.tabOrder.includes(tabId)) continue
    if (!await closeDocumentCore(tabId)) return { ok: false, closedAny }
    closedAny = true
  }
  return { ok: true, closedAny }
}

/** 读取任一标签的文件路径：活动标签优先用当前 store，非活动读快照。 */
export function getDocumentFilePath(id: string): string | null {
  if (id === documentStore.activeTabId) return documentStore.filePath
  return documentStore.snapshots.get(id)?.filePath ?? null
}

export async function activateAdjacentDocument(offset: number): Promise<boolean> {
  if (documentStore.busy) return false
  return enqueueCommand(async () => {
    const index = documentStore.tabOrder.indexOf(documentStore.activeTabId)
    const nextIndex = (index + offset + documentStore.tabOrder.length) % documentStore.tabOrder.length
    const activated = await activateDocumentCore(documentStore.tabOrder[nextIndex])
    await syncDirty()
    return activated
  })
}

export function setOleSession(sessionId: string, initialize?: () => void): void {
  resetActiveDocument(documentStore.activeTabId)
  documentStore.oleSessionId = sessionId
  documentStore.documentName = OLE_DOCUMENT_NAME
  documentStore.dirty = false
  initialize?.()
  void syncDirty().catch(() => undefined)
}
