import type { UpdateReason } from '../../../../shared/softwareUpdates'
import type { InstallSite } from './updateController'

/** 文档窗口：主进程 window.ts 登记的窗口，带着未保存标记。 */
export interface DocumentWindow {
  readonly id: number
  readonly dirty: boolean
  readonly unresponsive: boolean
  close(): void
}

export type ClosePromptChoice = 'save' | 'discard' | 'cancel'
type SettleOutcome = Awaited<ReturnType<InstallSite['settleDocuments']>>

/** 安装现场能看到的主进程状态。全部由主进程提供，单测用替身。 */
export interface InstallSitePorts {
  /** 还开着的文档窗口。 */
  documentWindows(): readonly DocumentWindow[]
  /** 所有开着的窗口数。比文档窗口和已登记的结果窗多出来的，就是未登记的窗口。 */
  openWindowCount(): number
  /** OLE 嵌入对象是否仍在编辑。 */
  oleActive(): boolean
  /** 用户在关窗提示里选了什么。 */
  onClosePrompt(listener: (windowId: number, choice: ClosePromptChoice) => void): () => void
  /** 窗口的未保存标记变了。 */
  onDirty(listener: (windowId: number, dirty: boolean) => void): () => void
  /** 窗口关掉了。 */
  onClosed(listener: (windowId: number) => void): () => void
  /** 应用开始正常退出。 */
  onQuit(listener: () => void): () => void
  /** 系统要求关机或注销。 */
  onShutdown(listener: () => void): () => void
  /** 安装程序启动后：关闭剩下的窗口并退出应用。 */
  restart(): Promise<void>
}

/**
 * 安装前的现场。它只观察和等待，自己不启动任何东西：
 * 保存走既有的关窗提示，退出和关机信号让本次确认作废，现场有变化就停。
 * 最后一扇文档窗口在尝试期间先不关，等安装程序启动后再关；启动失败时窗口还在。
 */
export class UpdateInstallSite implements InstallSite {
  private readonly releases: Array<() => void> = []
  private readonly resultWindows = new Set<number>()
  private resultWindowRevision = 0
  private resultWindowRevisionAtConfirmation: number | undefined
  private confirmation: ((windowIds: readonly number[]) => Promise<boolean>) | undefined
  private active = false
  private cancelled = false
  private quitSignals = 0
  private quitAtStart = 0
  private shuttingDown = false
  private baseline = new Map<number, boolean>()
  private waiting: { windowId: number; finish: (outcome: SettleOutcome) => void } | undefined

  constructor(private readonly ports: InstallSitePorts) {
    this.releases.push(
      this.ports.onClosePrompt((windowId, choice) => { if (choice === 'cancel') this.finish(windowId, 'cancelled') }),
      // 保存全部完成后渲染端把标记清掉；选「不保存」时也是先清标记再关窗。
      this.ports.onDirty((windowId, dirty) => { if (!dirty) this.finish(windowId, 'saved') }),
      this.ports.onClosed((windowId) => { this.unregisterResultWindow(windowId); this.finish(windowId, 'saved') }),
      this.ports.onQuit(() => { this.quitSignals += 1; this.waiting?.finish('aborted') }),
      this.ports.onShutdown(() => { this.shuttingDown = true; this.waiting?.finish('aborted') }),
    )
  }

  dispose(): void {
    for (const release of this.releases.splice(0)) release()
  }

  /** 结果窗由它的所有者登记为只读。没登记的窗口不算只读，会让安装停止。 */
  registerReadonlyResultWindow(windowId: number): () => void {
    if (!this.resultWindows.has(windowId)) {
      this.resultWindows.add(windowId)
      this.resultWindowRevision += 1
    }
    return () => { this.unregisterResultWindow(windowId) }
  }

  private unregisterResultWindow(windowId: number): void {
    if (this.resultWindows.delete(windowId)) this.resultWindowRevision += 1
  }

  /** 有只读结果窗时先告知会关闭并取得确认。界面层登记这个函数；没登记时遇到结果窗就停。 */
  setResultWindowConfirmation(provider: ((windowIds: readonly number[]) => Promise<boolean>) | undefined): void {
    this.confirmation = provider
  }

  /** 尝试进行期间，渲染端请求关闭最后一扇文档窗口时先搁下。 */
  holdWindow(windowId: number): boolean {
    const windows = this.ports.documentWindows()
    return this.active && windows.length === 1 && windows[0].id === windowId
  }

  /** 渲染端上报：这个窗口的「保存全部」没有完成。 */
  reportDocuments(windowId: number): void {
    this.finish(windowId, 'failed')
  }

  begin(): void {
    this.active = true
    this.cancelled = false
    // 退出信号只和这次尝试比；被用户取消的退出不该挡住之后的安装。关机信号一直有效。
    this.quitAtStart = this.quitSignals
    this.resultWindowRevisionAtConfirmation = undefined
    this.baseline = new Map(this.ports.documentWindows().map((window) => [window.id, window.dirty]))
  }

  end(): void {
    this.active = false
    this.resultWindowRevisionAtConfirmation = undefined
    this.waiting?.finish('aborted')
  }

  exitReason(): 'install' | 'quit' | 'shutdown' | 'cancelled' {
    if (this.cancelled) return 'cancelled'
    if (this.shuttingDown) return 'shutdown'
    return this.quitSignals !== this.quitAtStart ? 'quit' : 'install'
  }

  changed(): ReturnType<InstallSite['changed']> {
    const windows = this.ports.documentWindows()
    if (this.ports.oleActive()) return 'ole-active'
    if (this.ports.openWindowCount() > windows.length + this.resultWindows.size) return 'unknown-window'
    if (this.resultWindowRevisionAtConfirmation !== undefined &&
      this.resultWindowRevisionAtConfirmation !== this.resultWindowRevision) return 'not-confirmed'
    for (const window of windows) {
      // 尝试开始后才开的窗口，或者原本干净、已处理过的窗口又变脏了。
      if (!this.baseline.has(window.id)) return 'documents-changed'
      if (this.baseline.get(window.id) === false && window.dirty) return 'documents-changed'
    }
    return undefined
  }

  async settleDocuments(): Promise<SettleOutcome> {
    let settled = false
    for (;;) {
      if (this.exitReason() !== 'install') return 'aborted'
      const changed = this.changed()
      if (changed) return 'aborted'
      const windows = this.ports.documentWindows()
      const dirty = windows.find((window) => window.dirty)
      if (!dirty) {
        // 其他窗口也可能自行完成保存。到这里全部干净，之后再变脏必须重新确认安装。
        this.baseline = new Map(windows.map((window) => [window.id, false]))
        return settled ? 'saved' : 'clean'
      }
      const outcome = await this.settle(dirty)
      if (outcome !== 'saved') return outcome
      this.baseline.set(dirty.id, false)
      settled = true
    }
  }

  /** 对一扇脏窗口发起既有的关窗流程，等它的结果。 */
  private settle(window: DocumentWindow): Promise<SettleOutcome> {
    // 渲染端没有响应时保存不了：不强行关，交给用户处理
    if (window.unresponsive) return Promise.resolve('failed')
    return new Promise((resolve) => {
      const finish = (outcome: SettleOutcome): void => {
        this.waiting = undefined
        resolve(outcome)
      }
      this.waiting = { windowId: window.id, finish }
      window.close()
      // 关窗可能当场完成：窗口已经不脏，或者已经没了
      if (this.waiting?.windowId === window.id && !this.ports.documentWindows().some((open) => open.id === window.id)) {
        finish('saved')
      }
    })
  }

  private finish(windowId: number, outcome: SettleOutcome): void {
    if (this.waiting?.windowId === windowId) this.waiting.finish(outcome)
  }

  cancel(): void {
    if (this.active) this.cancelled = true
    this.waiting?.finish('aborted')
  }

  oleActive(): boolean { return this.ports.oleActive() }

  readonlyResultWindows(): number { return this.resultWindows.size }

  confirmClosingResultWindows(): Promise<boolean> {
    this.resultWindowRevisionAtConfirmation = this.resultWindowRevision
    if (this.resultWindows.size === 0) return Promise.resolve(true)
    return this.confirmation ? this.confirmation([...this.resultWindows]) : Promise.resolve(false)
  }

  restart(): Promise<void> { return this.ports.restart() }
}
