import type { DraftRecord } from './autosave'

const databaseName = 'moldesign-retained-drafts'
const storeName = 'drafts'

export interface RetainedDraft {
  id: string
  version: string
  draft: DraftRecord
}

export type RetainedDraftRef = Pick<RetainedDraft, 'id' | 'version'>

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transact<T>(
  mode: IDBTransactionMode,
  operate: (store: IDBObjectStore, result: (value: T) => void) => void,
): Promise<T> {
  const database = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode)
      let result: T
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(transaction.error ?? new Error('草稿保留事务已中止'))
      operate(transaction.objectStore(storeName), (value) => { result = value })
    })
  } finally {
    database.close()
  }
}

export function keepRetainedDraft(draft: DraftRecord): Promise<void> {
  const saved: RetainedDraft = { id: crypto.randomUUID(), version: crypto.randomUUID(), draft: structuredClone(draft) }
  return transact('readwrite', (store, result) => {
    store.add(saved)
    result(undefined)
  })
}

export function listRetainedDrafts(): Promise<RetainedDraft[]> {
  return transact('readonly', (store, result) => {
    const read = store.getAll()
    read.onsuccess = () => {
      const drafts: RetainedDraft[] = read.result
      result(drafts.sort((a, b) => b.draft.savedAt.localeCompare(a.draft.savedAt)))
    }
  })
}

export function readRetainedDraft(expected: RetainedDraftRef): Promise<RetainedDraft | null> {
  return transact('readonly', (store, result) => {
    const read = store.get(expected.id)
    read.onsuccess = () => {
      const current: RetainedDraft | undefined = read.result
      result(current?.version === expected.version ? current : null)
    }
  })
}

export function removeRetainedDraft(expected: RetainedDraftRef): Promise<boolean> {
  return transact('readwrite', (store, result) => {
    const read = store.get(expected.id)
    read.onsuccess = () => {
      const current: RetainedDraft | undefined = read.result
      if (current?.version !== expected.version) {
        result(false)
        return
      }
      store.delete(expected.id)
      result(true)
    }
  })
}

const openedDrafts = new Map<string, { ref: RetainedDraftRef; openingRevision: number }>()

export function trackRetainedDraft(draftId: string, ref: RetainedDraftRef, openingRevision: number): void {
  openedDrafts.set(draftId, { ref, openingRevision })
}

export function forgetRetainedDraft(draftId: string): void {
  openedDrafts.delete(draftId)
}

/** 等编辑后的工作稿已经写入自动恢复库，再按打开时的版本移出保留列表。 */
export async function finishRetainedDraftHandoff(draftId: string, revision: number): Promise<void> {
  const opened = openedDrafts.get(draftId)
  if (!opened || revision <= opened.openingRevision) return
  try {
    await removeRetainedDraft(opened.ref)
    if (openedDrafts.get(draftId) === opened) forgetRetainedDraft(draftId)
  } catch {
    // 清理失败继续保留原稿，下次成功写工作稿时再试。
  }
}
