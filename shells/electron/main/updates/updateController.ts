import {
  defaultUpdatePreferences, type UpdateFailure, type UpdatePreferences, type UpdateReason, type UpdateStatus,
} from '../../../../shared/softwareUpdates'

/** 交给安装步骤的就绪包。path 只在主进程里用，不进状态。 */
export interface ReadyInstaller {
  readonly version: string
  readonly path: string
}

export interface UpdateBackend {
  /** 取清单并验签；没有更高的版本时返回 undefined。 */
  check(): Promise<{ version: string; releaseNotes?: string } | undefined>
  download(progress: (percent: number) => void): Promise<void>
  verify(version: string): Promise<void>
  /**
   * 在独占状态下最后复验，把同一个文件交给 use。从复验到 use 返回，后端不接受别的操作，
   * 所以交给 use 的就是复验过的那个文件；启动安装程序也在 use 里完成。
   */
  withReadyInstaller<T>(version: string, use: (installer: ReadyInstaller) => Promise<T>): Promise<T>
  /** 启动已复验的安装包。只在 withReadyInstaller 的 use 里调用；启动失败时拒绝。 */
  launch(installer: ReadyInstaller): Promise<void>
}

/** 后端失败。failure 给状态用，reason 是可翻译的枚举；原始的错误信息不带出来。 */
export class UpdateAttemptError extends Error {
  readonly failure: UpdateFailure
  readonly reason: UpdateReason

  constructor(failure: UpdateFailure, reason: UpdateReason) {
    super(`更新没有完成（${failure}：${reason}）`)
    this.name = 'UpdateAttemptError'
    this.failure = failure
    this.reason = reason
  }
}

export interface UpdateStorage {
  lastAutomaticCheck(): number
  recordAutomaticCheck(time: number): void
  pendingVersion?: string
  savePendingVersion(version: string | undefined): void
  preferences: UpdatePreferences
  savePreferences(preferences: UpdatePreferences): void
}

/** 安装前主进程要逐项核对的现场。全部由主进程提供，渲染层不能代替。 */
export interface InstallSite {
  /** 安装尝试开始。之后出现的退出、关机或注销信号都会让这次确认作废。 */
  begin(): void
  /** 安装尝试结束，无论成败。归还「最后一扇窗口先不关」的占用。 */
  end(): void
  /** 为什么在关窗口：只有 install（用户确认了本次安装）才允许启动安装程序。 */
  exitReason(): 'install' | 'quit' | 'shutdown' | 'cancelled'
  /**
   * 把未保存的图稿处理妥当。clean 是没有未保存的；saved 是已保存或用户选择不保存；
   * cancelled 是用户取消；failed 是保存没有完成；aborted 是等待被打断。
   */
  settleDocuments(): Promise<'clean' | 'saved' | 'cancelled' | 'failed' | 'aborted'>
  /** 现场变了：窗口或图稿状态与本次确认不符，或者有 OLE 占用。没变时返回 undefined。 */
  changed(): Extract<UpdateReason, 'ole-active' | 'unknown-window' | 'documents-changed' | 'not-confirmed'> | undefined
  /** OLE 嵌入对象是否仍在编辑。 */
  oleActive(): boolean
  /** 已登记的只读结果窗数量；未登记的窗口不算只读。 */
  readonlyResultWindows(): number
  /** 记录本次结果窗集合，有只读结果窗时先告知会关闭并取得确认。 */
  confirmClosingResultWindows(): Promise<boolean>
  /** 终止等在保存提示上的尝试。 */
  cancel(): void
  /** 安装尝试进行期间，先不关最后一扇文档窗口。 */
  holdWindow(windowId: number): boolean
  /** 渲染端上报：这扇窗口的保存全部没有完成。 */
  reportDocuments(windowId: number): void
  /** 安装程序启动后：关闭剩下的窗口并退出应用。 */
  restart(): Promise<void>
}

const checkInterval = 24 * 60 * 60 * 1000

/** 后端抛出的错误归到环节和原因。不是 UpdateAttemptError 的一律算 internal，原始信息不带出来。 */
function attempt(error: unknown): UpdateAttemptError {
  return error instanceof UpdateAttemptError ? error : new UpdateAttemptError('install', 'internal')
}

export class UpdateController {
  private data: UpdateStatus
  private operation: Promise<UpdateStatus> | undefined
  private completionNotice: string | undefined
  private site: InstallSite | undefined
  private cancelRequested = false

  constructor(
    currentVersion: string,
    private readonly backend: UpdateBackend | undefined,
    private readonly storage: UpdateStorage,
    private readonly publish: (status: UpdateStatus) => void,
  ) {
    this.data = {
      phase: backend ? 'idle' : 'unavailable', currentVersion, preferences: storage.preferences,
      version: backend && storage.pendingVersion !== currentVersion ? storage.pendingVersion : undefined,
    }
    if (backend && storage.pendingVersion === currentVersion) this.completionNotice = currentVersion
  }

  status(): UpdateStatus { return this.data }

  initialStatus(): UpdateStatus {
    const updatedVersion = this.completionNotice
    if (!updatedVersion) return this.data
    if (!this.data.version) this.storage.savePendingVersion(undefined)
    this.completionNotice = undefined
    return { ...this.data, updatedVersion }
  }

  /** 只认自动检查和后台下载两项；多出来的键（比如旧的退出安装）不保存。 */
  setPreferences(preferences: UpdatePreferences): UpdateStatus {
    const next: UpdatePreferences = { autoCheck: preferences.autoCheck === true, backgroundDownload: preferences.backgroundDownload === true }
    this.storage.savePreferences(next)
    return this.update({ preferences: next })
  }

  private update(patch: Partial<UpdateStatus>): UpdateStatus {
    this.data = { ...this.data, ...patch }
    this.publish(this.data)
    return this.data
  }

  private run(action: () => Promise<UpdateStatus>): Promise<UpdateStatus> {
    if (this.operation) return this.operation
    const operation = Promise.resolve().then(action).finally(() => { this.operation = undefined })
    this.operation = operation
    return operation
  }

  check(automatic = false, time = Date.now()): Promise<UpdateStatus> {
    const backend = this.backend
    if (!backend || this.data.phase === 'installing') return Promise.resolve(this.data)
    const lastCheck = automatic ? this.storage.lastAutomaticCheck() : 0
    if (automatic && (!this.data.preferences.autoCheck || (lastCheck > 0 && time >= lastCheck && time - lastCheck < checkInterval))) {
      return Promise.resolve(this.data)
    }
    // 就绪后不再检查，手动也不查：一次 check 会从头开始，把已就绪的包删掉。
    if (this.data.phase === 'ready') return Promise.resolve(this.data)
    return this.run(() => this.checkVersion(backend, automatic, time))
  }

  private async checkVersion(backend: UpdateBackend, automatic: boolean, time: number): Promise<UpdateStatus> {
    if (automatic) this.storage.recordAutomaticCheck(time)
    this.update({ phase: 'checking', percent: undefined, failure: undefined, reason: undefined })
    let candidate: Awaited<ReturnType<UpdateBackend['check']>>
    try {
      candidate = await backend.check()
    } catch (error) {
      return this.update({ phase: 'error', failure: 'check', reason: attempt(error).reason })
    }
    if (this.data.version !== candidate?.version) this.storage.savePendingVersion(candidate?.version)
    if (!candidate) return this.update({ phase: 'current', version: undefined, releaseNotes: undefined })
    this.update({ phase: 'available', version: candidate.version, releaseNotes: candidate.releaseNotes })
    return this.data.preferences.backgroundDownload && (!automatic || this.data.preferences.autoCheck)
      ? this.downloadVersion(backend, candidate.version) : this.data
  }

  /** 下载失败或启动失败后可以重试；其余状态不接受。 */
  download(): Promise<UpdateStatus> {
    const { phase, version, failure } = this.data
    const backend = this.backend
    if (!backend || !version || (phase !== 'available' && !(phase === 'error' && (failure === 'download' || failure === 'install')))) {
      return Promise.resolve(this.data)
    }
    return this.run(() => this.downloadVersion(backend, version))
  }

  private async downloadVersion(backend: UpdateBackend, version: string): Promise<UpdateStatus> {
    this.update({ phase: 'downloading', percent: 0, failure: undefined, reason: undefined })
    try {
      await backend.download((percent) => {
        const rounded = Math.max(0, Math.min(100, Math.round(percent)))
        if (this.data.phase === 'downloading' && Number.isFinite(rounded) && rounded !== this.data.percent) this.update({ percent: rounded })
      })
      await backend.verify(version)
      return this.update({ phase: 'ready', percent: 100 })
    } catch (error) {
      return this.update({ phase: 'error', failure: 'download', percent: undefined, reason: attempt(error).reason })
    }
  }

  /**
   * 安装用户确认的那个版本并重启。只有就绪的版本才能确认；版本不一致时什么也不做。
   * 最后的复验和启动交接都在后端的独占状态里完成，中途的检查或清理插不进来。
   * 停在保护条件上时状态仍是 ready，原因放在 reason 里，用户处理妥当后可以再次确认。
   */
  install(version: string, site: InstallSite): Promise<UpdateStatus> {
    const backend = this.backend
    if (!backend || this.data.phase !== 'ready') return Promise.resolve(this.data)
    if (version !== this.data.version) return Promise.resolve(this.update({ failure: 'busy', reason: 'version-mismatch' }))
    if (this.operation) return this.operation
    this.site = site
    this.cancelRequested = false
    return this.run(() => this.installReady(backend, version, site))
  }

  /** 放手。最后复验还在进行时记下取消；等在保存提示上时打断等待。 */
  cancel(): Promise<UpdateStatus> {
    if (!this.site) return Promise.resolve(this.data)
    this.cancelRequested = true
    this.site.cancel()
    return Promise.resolve(this.data)
  }

  private async installReady(backend: UpdateBackend, version: string, site: InstallSite): Promise<UpdateStatus> {
    const stopped = (reason: UpdateReason): UpdateAttemptError => new UpdateAttemptError('busy', reason)
    const checkSite = (): void => {
      if (this.cancelRequested) throw stopped('cancelled')
      const exit = site.exitReason()
      if (exit === 'quit' || exit === 'shutdown') throw stopped('not-confirmed')
      if (exit === 'cancelled') throw stopped('cancelled')
      const changed = site.changed()
      if (changed) throw stopped(changed)
      if (site.oleActive()) throw stopped('ole-active')
    }
    this.update({ failure: undefined, reason: undefined })
    site.begin()
    try {
      checkSite()
      const settled = await site.settleDocuments()
      if (settled === 'cancelled') throw stopped('save-cancelled')
      if (settled === 'failed') throw stopped('save-failed')
      checkSite()
      if (settled === 'aborted') throw stopped('cancelled')

      if (!(await site.confirmClosingResultWindows())) throw stopped('cancelled')
      checkSite()

      await backend.withReadyInstaller(version, async (installer) => {
        if (installer.version !== version || this.data.version !== version || this.data.phase !== 'ready') {
          throw stopped('version-mismatch')
        }
        // 复验期间确认和现场都可能变化。最后核对后直接启动，期间不再等待用户操作。
        checkSite()
        const launching = backend.launch(installer)
        this.update({ phase: 'installing', failure: undefined, reason: undefined })
        // 等安装程序真的启动了再关窗口：启动失败时窗口都还在，错误看得到
        await launching
        await site.restart().catch(() => undefined)
      })
      return this.data
    } catch (error) {
      if (error instanceof UpdateAttemptError && error.failure === 'busy') return this.update({ failure: 'busy', reason: error.reason })
      return this.update({ phase: 'error', failure: 'install', reason: attempt(error).reason })
    } finally {
      this.site = undefined
      site.end()
    }
  }

  /** 安装程序启动后又失败时由主进程调用。 */
  installFailed(): void {
    if (this.data.phase === 'installing') this.update({ phase: 'error', failure: 'install', reason: 'internal' })
  }
}

export const noUpdateStorage: UpdateStorage = {
  lastAutomaticCheck: () => 0,
  recordAutomaticCheck: () => undefined,
  savePendingVersion: () => undefined,
  preferences: defaultUpdatePreferences,
  savePreferences: () => undefined,
}
