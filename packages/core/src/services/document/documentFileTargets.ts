import { getDocumentFiles } from '../../platform'
import { pathReference, type DocumentReference } from '../../platform/documents'
import { documentStore } from './documentStore'
import type { DocumentHistory } from './documentHistory'

interface BoundDocument {
  documentRef?: DocumentReference | null
  filePath: string | null
  recoverySource: DocumentReference | string | null
  history: DocumentHistory
}

export interface DocumentOperationOrigin {
  readonly tabId: string
  readonly history: DocumentHistory
  readonly revision: number
  /** 发起时的编辑器会话对象；同一标签重新挂载会得到不同对象。 */
  readonly editorSession: object | null
}

function boundDocument(tabId: string): BoundDocument | undefined {
  return tabId === documentStore.activeTabId ? documentStore : documentStore.snapshots.get(tabId)
}

/** 标签当前实际持有的存储目标；恢复副本的来源不是它的当前目标。 */
export function documentTabTarget(tabId: string): DocumentReference | null {
  const document = boundDocument(tabId)
  return document?.documentRef ?? (document?.filePath ? pathReference(document.filePath) : null)
}

export function documentTabRecoverySource(tabId: string): DocumentReference | string | null {
  return boundDocument(tabId)?.recoverySource ?? null
}

/** 发起操作时的标签、历史对象和修订；历史对象身份可区分切走再切回与新开标签。 */
export function captureDocumentOrigin(): DocumentOperationOrigin {
  return {
    tabId: documentStore.activeTabId,
    history: documentStore.history,
    revision: documentStore.revision,
    editorSession: documentStore.editorSessions.get(documentStore.activeTabId) ?? null,
  }
}

export function isActiveDocumentOrigin(origin: DocumentOperationOrigin): boolean {
  return documentStore.activeTabId === origin.tabId && documentStore.history === origin.history
}

export function isDocumentOriginAlive(origin: DocumentOperationOrigin): boolean {
  return boundDocument(origin.tabId)?.history === origin.history
}

export function isDocumentEditorCurrent(origin: DocumentOperationOrigin): boolean {
  return (documentStore.editorSessions.get(origin.tabId) ?? null) === origin.editorSession
}

/** 核磁等独立成果不属于某个活动标签；写入时仍不能覆盖任一恢复副本的原件。 */
export function findProtectedRecoverySource(target: DocumentReference): string | null {
  const files = getDocumentFiles()
  for (const tabId of documentStore.tabOrder) {
    const source = documentTabRecoverySource(tabId)
    if (source && files.same(target, typeof source === 'string' ? pathReference(source) : source)) return tabId
  }
  return null
}

/** 在活动实时状态和非活动快照中查找持有目标引用的标签，可排除本次操作的实际发起者。 */
export function findBoundDocumentTab(target: DocumentReference, exceptTabId?: string): string | null {
  const files = getDocumentFiles()
  for (const tabId of documentStore.tabOrder) {
    if (tabId === exceptTabId) continue
    const bound = documentTabTarget(tabId)
    if (bound && files.same(target, bound)) return tabId
  }
  return null
}
