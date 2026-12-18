import { describe, expect, it } from 'vitest'
import {
  EditorSessionError,
  EditorSessionRegistry,
  type EditorSession,
} from '../../packages/core/src/ketcher/EditorSession'

function registry() {
  return new EditorSessionRegistry<{ id: string }>()
}

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(EditorSessionError)
    expect((error as EditorSessionError).code).toBe(code)
    return
  }
  throw new Error(`预期抛出 ${code}，但函数正常返回`)
}

describe('EditorSession 注册表契约（A08-01）', () => {
  it('mount 后状态为 mounted，可按 tabId 取回', () => {
    const sessions = registry()
    const session = sessions.mount('tab-1', { id: 'adapter-1' })
    expect(session.status).toBe('mounted')
    expect(session.adapter).toEqual({ id: 'adapter-1' })
    expect(sessions.get('tab-1')).toBe(session)
  })

  it('重复 mount 未销毁的 tabId 被拒绝', () => {
    const sessions = registry()
    sessions.mount('tab-1', { id: 'a' })
    expectCode(() => sessions.mount('tab-1', { id: 'b' }), 'already-mounted')
  })

  it('dispose 后可以重新 mount 同 tabId', () => {
    const sessions = registry()
    const old = sessions.mount('tab-1', { id: 'a' })
    sessions.dispose('tab-1')
    const next = sessions.mount('tab-1', { id: 'b' })
    expect(sessions.isRevisionCurrent(old, 0)).toBe(false)
    expect(next.status).toBe('mounted')
    expect(next.adapter).toEqual({ id: 'b' })
  })

  it('activate/suspend 迁移状态；suspend 不取消会话', () => {
    const sessions = registry()
    const session = sessions.mount('tab-1', { id: 'a' })
    expect(sessions.activate('tab-1')).toBe(session)
    expect(session.status).toBe('active')
    sessions.suspend('tab-1')
    expect(session.status).toBe('suspended')
    expect(session.abort.signal.aborted).toBe(false)
    sessions.activate('tab-1')
    expect(session.status).toBe('active')
  })

  it('未知 tabId 的 activate/suspend 被拒绝', () => {
    const sessions = registry()
    expectCode(() => sessions.activate('missing'), 'unknown-tab')
    expectCode(() => sessions.suspend('missing'), 'unknown-tab')
  })

  it('disposed 会话的 activate/suspend 被拒绝', () => {
    const sessions = registry()
    sessions.mount('tab-1', { id: 'a' })
    sessions.dispose('tab-1')
    expectCode(() => sessions.activate('tab-1'), 'unknown-tab')
    expectCode(() => sessions.suspend('tab-1'), 'unknown-tab')
  })

  it('dispose 幂等、未知 tabId 为空操作，并取消 AbortSignal', () => {
    const sessions = registry()
    const session = sessions.mount('tab-1', { id: 'a' })
    sessions.dispose('tab-1')
    expect(session.status).toBe('disposed')
    expect(session.abort.signal.aborted).toBe(true)
    expect(() => sessions.dispose('tab-1')).not.toThrow()
    expect(() => sessions.dispose('missing')).not.toThrow()
  })

  it('revision 递增且过期检查可靠', () => {
    const sessions = registry()
    sessions.mount('tab-1', { id: 'a' })
    const session = sessions.get('tab-1')!
    const revision = sessions.bumpRevision('tab-1')
    expect(revision).toBe(1)
    expect(sessions.isRevisionCurrent(session, revision)).toBe(true)
    sessions.bumpRevision('tab-1')
    expect(sessions.isRevisionCurrent(session, revision)).toBe(false)
    // 销毁后任何 revision 都过期
    const current = sessions.get('tab-1') as EditorSession<{ id: string }>
    sessions.dispose('tab-1')
    expect(sessions.isRevisionCurrent(current, current.revision)).toBe(false)
  })

  it('注册表不提供“当前全局 Editor”，只有显式 tabId 查询', () => {
    const sessions = registry()
    sessions.mount('tab-1', { id: 'a' })
    sessions.mount('tab-2', { id: 'b' })
    expect('current' in sessions).toBe(false)
    expect('active' in sessions).toBe(false)
    expect(sessions.list().map((item) => item.tabId)).toEqual(['tab-1', 'tab-2'])
  })
})
