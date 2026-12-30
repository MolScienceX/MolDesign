import { beforeEach, describe, expect, it } from 'vitest'
import {
  draftSaveFailureRevision,
  forgetDraftSaveNotice,
  isDraftSaveFailed,
  markDraftSaveFailure,
  markDraftSaveSuccess,
  resetDraftSaveNotices,
  retireDraftSaveNotice,
} from '../../packages/core/src/services/document/draftSaveNotice'

describe('草稿失败提示归属与修订水位', () => {
  beforeEach(resetDraftSaveNotices)

  it('同稿后续失败合并为一条，失败修订保留最高值；清除后新的更高修订可再出现', () => {
    expect(markDraftSaveFailure('draft-a', 2)).toBe(true)
    expect(markDraftSaveFailure('draft-a', 2)).toBe(false)
    expect(markDraftSaveFailure('draft-a', 3)).toBe(false)
    expect(markDraftSaveFailure('draft-a', 1)).toBe(false)
    expect(isDraftSaveFailed('draft-a')).toBe(true)
    expect(draftSaveFailureRevision('draft-a')).toBe(3)

    expect(markDraftSaveSuccess('draft-a', 3), '真正提交到失败修订或更新才清').toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(false)
    expect(draftSaveFailureRevision('draft-a')).toBeNull()
    expect(markDraftSaveFailure('draft-a', 3), '成功水位挡住迟到的同旧修订失败').toBe(false)
    expect(markDraftSaveFailure('draft-a', 4), '成功后新的失败重新提示一次').toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(true)
  })

  it('旧修订成功迟到不清新失败；足够新的成功才清，随后旧失败迟到不复活', () => {
    expect(markDraftSaveFailure('draft-a', 5)).toBe(true)
    expect(markDraftSaveSuccess('draft-a', 4)).toBe(false)
    expect(isDraftSaveFailed('draft-a')).toBe(true)
    expect(draftSaveFailureRevision('draft-a')).toBe(5)
    expect(markDraftSaveSuccess('draft-a', 5)).toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(false)
    expect(markDraftSaveFailure('draft-a', 4)).toBe(false)
    expect(isDraftSaveFailed('draft-a')).toBe(false)
    expect(markDraftSaveFailure('draft-a', 6)).toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(true)
  })

  it('A/B 各自归属：别稿成功或关闭不移 A 的提示，也不改 B', () => {
    expect(markDraftSaveFailure('draft-a', 1)).toBe(true)
    expect(markDraftSaveFailure('draft-b', 1)).toBe(true)
    expect(markDraftSaveSuccess('draft-b', 1)).toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(true)
    expect(isDraftSaveFailed('draft-b')).toBe(false)
    expect(markDraftSaveFailure('draft-b', 2)).toBe(true)
    expect(forgetDraftSaveNotice('draft-a'), '明确关闭只清已离开的 A').toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(false)
    expect(isDraftSaveFailed('draft-b')).toBe(true)
    expect(markDraftSaveSuccess('draft-b', 2)).toBe(true)
    expect(isDraftSaveFailed('draft-b')).toBe(false)
  })

  it('正式保存/撤销退回保存点只清该稿，旧修订失败不复活；之后新失败可再提示', () => {
    expect(markDraftSaveFailure('draft-a', 7)).toBe(true)
    expect(retireDraftSaveNotice('draft-a', 7), '保存点/撤销后草稿不再需要').toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(false)
    expect(markDraftSaveFailure('draft-a', 7)).toBe(false)
    expect(markDraftSaveSuccess('draft-a', 7)).toBe(false)
    expect(markDraftSaveFailure('draft-a', 8)).toBe(true)
    expect(isDraftSaveFailed('draft-a')).toBe(true)
    expect(retireDraftSaveNotice('draft-a', 8)).toBe(true)
    expect(markDraftSaveFailure('draft-a', 8)).toBe(false)
  })

  it('明确关闭立墓碑：旧实例的迟到失败、成功和旧稿 ID 都不能显示；同名重开的新 draftId 独立', () => {
    expect(markDraftSaveFailure('draft-old', 9)).toBe(true)
    expect(forgetDraftSaveNotice('draft-old')).toBe(true)
    expect(markDraftSaveFailure('draft-old', 10)).toBe(false)
    expect(markDraftSaveSuccess('draft-old', 10)).toBe(false)
    expect(isDraftSaveFailed('draft-old')).toBe(false)
    expect(isDraftSaveFailed('draft-reopened'), '同名重开使用新 draftId，不带旧提示').toBe(false)
    expect(markDraftSaveFailure('draft-reopened', 1)).toBe(true)
    expect(isDraftSaveFailed('draft-reopened')).toBe(true)
  })
})
