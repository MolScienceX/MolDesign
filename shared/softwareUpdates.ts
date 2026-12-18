/** 更新偏好。旧版的「退出时安装」已作废：这个键没有对应的设置项，读到也会丢掉。 */
export interface UpdatePreferences {
  autoCheck: boolean
  backgroundDownload: boolean
}

export const defaultUpdatePreferences: Readonly<UpdatePreferences> = Object.freeze({
  autoCheck: true,
  backgroundDownload: true,
})

export type UpdatePhase = 'unavailable' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'

/** 失败发生在哪个环节。 */
export type UpdateFailure = 'check' | 'download' | 'install' | 'busy'

/**
 * 失败或停止的原因。每个值都是稳定的枚举，渲染端可以直接当翻译键用。
 * 状态里只有这些枚举和版本号，不带本地路径，也不带含参数的地址。
 * 前 16 个与下载后端的失败原因同名。
 */
export type UpdateReason =
  | 'not-configured'
  | 'invalid-config'
  | 'busy'
  | 'cancelled'
  | 'network'
  | 'http-status'
  | 'unsafe-redirect'
  | 'response-too-large'
  | 'response-invalid'
  | 'untrusted-manifest'
  | 'cache'
  | 'no-candidate'
  | 'download-incomplete'
  | 'verification'
  | 'not-ready'
  | 'internal'
  /** 要装的版本与已就绪的版本不一致。 */
  | 'version-mismatch'
  /** 出现了退出、关机或注销的信号，这次确认不再有效。 */
  | 'not-confirmed'
  /** OLE 嵌入对象仍在编辑。 */
  | 'ole-active'
  /** 有窗口既不是文档窗口，也没有登记为只读结果窗。 */
  | 'unknown-window'
  /** 后台图稿变脏，或者开了新的窗口。 */
  | 'documents-changed'
  /** 用户在保存提示里选了取消。 */
  | 'save-cancelled'
  /** 保存没有完成。 */
  | 'save-failed'

export interface UpdateStatus {
  currentVersion: string
  updatedVersion?: string
  phase: UpdatePhase
  version?: string
  releaseNotes?: string
  percent?: number
  failure?: UpdateFailure
  reason?: UpdateReason
  preferences: UpdatePreferences
}

/** 渲染端上报：保存全部没有完成（保存失败，或用户在另存为对话框里取消）。 */
export type UpdateDocumentsOutcome = 'not-saved'

/** 渲染端能做的请求。只能请求动作，不能指定安装目标：地址、公钥和可执行路径都在主进程。 */
export interface UpdateServices {
  getStatus(): Promise<UpdateStatus>
  check(): Promise<UpdateStatus>
  download(): Promise<UpdateStatus>
  /**
   * 确认安装当前就绪的版本并重启。version 是界面上显示给用户确认的那个版本，
   * 与就绪的版本不一致时拒绝；它不是安装目标，安装哪个文件由主进程决定。
   */
  install(version: string): Promise<UpdateStatus>
  /** 放手：终止等在保存提示上的安装尝试，回到就绪。 */
  cancel(): Promise<UpdateStatus>
  setPreferences(preferences: UpdatePreferences): Promise<UpdateStatus>
  /** 「保存全部并关闭」没有保存完时上报，主进程据此停止安装。 */
  reportDocuments(outcome: UpdateDocumentsOutcome): Promise<void>
  subscribe(callback: (status: UpdateStatus) => void): () => void
}
