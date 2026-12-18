/**
 * 标签编辑器的挂载、切换、销毁与异步版本校验。
 *
 * 设计约束：
 * - 会话以 `tabId` 为主键，注册表**不提供**“当前全局 Editor”；
 * - 每个会话有独立 revision（结构版本）与 AbortController（取消异步任务）；
 * - 状态机：mounted → active ⇄ suspended；disposed 是终态。
 */
export type EditorSessionStatus = 'mounted' | 'active' | 'suspended' | 'disposed'

export interface EditorSession<TAdapter = unknown> {
  readonly tabId: string
  adapter: TAdapter
  status: EditorSessionStatus
  /** 结构 revision：异步任务开始时记录，写回前用它判断是否过期。 */
  revision: number
  /** 会话级取消信号：dispose 时 abort，迟到任务必须检查 signal。 */
  readonly abort: AbortController
}

export type EditorSessionErrorCode = 'already-mounted' | 'unknown-tab' | 'disposed'

export class EditorSessionError extends Error {
  readonly code: EditorSessionErrorCode

  constructor(code: EditorSessionErrorCode, tabId: string) {
    super(`编辑器会话错误：${code}（tabId=${tabId}）`)
    this.name = 'EditorSessionError'
    this.code = code
  }
}

export class EditorSessionRegistry<TAdapter = unknown> {
  private readonly sessions = new Map<string, EditorSession<TAdapter>>()

  /** 挂载会话；已挂载且未销毁时拒绝重复 mount（React 重复渲染不得重复 mount）。 */
  mount(tabId: string, adapter: TAdapter): EditorSession<TAdapter> {
    const existing = this.sessions.get(tabId)
    if (existing && existing.status !== 'disposed') {
      throw new EditorSessionError('already-mounted', tabId)
    }
    const session: EditorSession<TAdapter> = {
      tabId,
      adapter,
      status: 'mounted',
      revision: 0,
      abort: new AbortController(),
    }
    this.sessions.set(tabId, session)
    return session
  }

  /** 激活：只有 mounted/active/suspended 可激活；disposed 与未知 tabId 均拒绝。 */
  activate(tabId: string): EditorSession<TAdapter> {
    const session = this.requireActiveDomain(tabId)
    session.status = 'active'
    return session
  }

  /** 挂起：只允许 active/suspended；挂起不取消会话。 */
  suspend(tabId: string): void {
    const session = this.requireActiveDomain(tabId)
    if (session.status === 'active') session.status = 'suspended'
  }

  /** 销毁：幂等；未知 tabId 为空操作；已销毁时再次调用也不抛错。 */
  dispose(tabId: string): void {
    const session = this.sessions.get(tabId)
    if (!session) return
    if (session.status === 'disposed') return
    session.status = 'disposed'
    this.sessions.delete(tabId)
    session.abort.abort()
  }

  get(tabId: string): EditorSession<TAdapter> | undefined {
    return this.sessions.get(tabId)
  }

  /** 递增结构 revision，返回新值。 */
  bumpRevision(tabId: string): number {
    const session = this.requireActiveDomain(tabId)
    session.revision += 1
    return session.revision
  }

  /** 异步写回前的过期检查：会话已销毁或 revision 已变化均视为过期。 */
  isRevisionCurrent(session: EditorSession<TAdapter>, revision: number): boolean {
    return this.sessions.get(session.tabId) === session && !session.abort.signal.aborted && session.revision === revision
  }

  /** 只读快照，便于测试与诊断；不暴露可写内部 Map。 */
  list(): Array<{ tabId: string; status: EditorSessionStatus; revision: number }> {
    return [...this.sessions.values()].map((session) => ({
      tabId: session.tabId,
      status: session.status,
      revision: session.revision,
    }))
  }

  private requireActiveDomain(tabId: string): EditorSession<TAdapter> {
    const session = this.sessions.get(tabId)
    if (!session) throw new EditorSessionError('unknown-tab', tabId)
    if (session.status === 'disposed') throw new EditorSessionError('disposed', tabId)
    return session
  }
}
