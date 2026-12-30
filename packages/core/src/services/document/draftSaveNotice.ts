/**
 * 非阻塞的标签级草稿失败状态。只按当前打开实例的 draftId 归属，并保留
 * “失败时修订”和最新成功/退出的水位，防止旧修订的迟到写入误清或复活提示。
 */
interface DraftSaveState {
  failedRevision: number | null
  succeededRevision: number
}

const states = new Map<string, DraftSaveState>()
const retiredDraftIds = new Set<string>()

export function isDraftSaveFailed(draftId: string): boolean {
  return !retiredDraftIds.has(draftId) && (states.get(draftId)?.failedRevision ?? null) !== null
}

export function draftSaveFailureRevision(draftId: string): number | null {
  return states.get(draftId)?.failedRevision ?? null
}

/** 实际写入失败才调用；返回是否从“无提示”变为“有提示”。 */
export function markDraftSaveFailure(draftId: string, revision: number): boolean {
  if (retiredDraftIds.has(draftId)) return false
  const current = states.get(draftId) ?? { failedRevision: null, succeededRevision: -1 }
  if (revision <= current.succeededRevision) return false
  const failedRevision = current.failedRevision === null ? revision : Math.max(current.failedRevision, revision)
  if (failedRevision === current.failedRevision) return false
  const becameVisible = current.failedRevision === null
  states.set(draftId, { ...current, failedRevision })
  return becameVisible
}

/** 真正提交成功后调用；只有成功覆盖了失败修订才清除提示。 */
export function markDraftSaveSuccess(draftId: string, revision: number): boolean {
  if (retiredDraftIds.has(draftId)) return false
  const current = states.get(draftId) ?? { failedRevision: null, succeededRevision: -1 }
  const succeededRevision = Math.max(current.succeededRevision, revision)
  let failedRevision = current.failedRevision
  let cleared = false
  if (failedRevision !== null && revision >= failedRevision) {
    failedRevision = null
    cleared = true
  }
  if (succeededRevision !== current.succeededRevision || failedRevision !== current.failedRevision) {
    states.set(draftId, { failedRevision, succeededRevision })
  }
  return cleared
}

/** 保存点、撤销或明确放弃后草稿不再需要；关闭该稿的提示，旧修订的失败不再复活。 */
export function retireDraftSaveNotice(draftId: string, revision: number): boolean {
  if (retiredDraftIds.has(draftId)) return false
  const current = states.get(draftId) ?? { failedRevision: null, succeededRevision: -1 }
  const wasVisible = current.failedRevision !== null
  const succeededRevision = Math.max(current.succeededRevision, revision)
  if (wasVisible || succeededRevision !== current.succeededRevision) {
    states.set(draftId, { failedRevision: null, succeededRevision })
  }
  return wasVisible
}

/** 明确关闭/放弃该草稿实例：移出界面并立墓碑，在途迟到写入不能复活旧提示。 */
export function forgetDraftSaveNotice(draftId: string): boolean {
  retiredDraftIds.add(draftId)
  const wasVisible = (states.get(draftId)?.failedRevision ?? null) !== null
  states.delete(draftId)
  return wasVisible
}

export function resetDraftSaveNotices(): void {
  states.clear()
  retiredDraftIds.clear()
}
