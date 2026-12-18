import type { UpdatePreferences, UpdateStatus } from '../../../../shared/softwareUpdates'
import { UpdateController, type InstallSite, type UpdateBackend, type UpdateStorage } from './updateController'

/** 主进程提供的运行环境。backend 为 undefined 时更新不可用，一次请求都不发。 */
export interface UpdateEnvironment {
  readonly currentVersion: string
  readonly backend: UpdateBackend | undefined
  readonly storage: UpdateStorage
  readonly site: InstallSite
  /** 缓存目录收拾妥当；会用到缓存目录的操作等它完成。 */
  readonly prepared: Promise<unknown>
  /** 状态有变化时推给界面。 */
  readonly publish: (status: UpdateStatus) => void
}

export interface UpdateService {
  /** 给界面的状态；上一次更新完成后的提示只带一次。 */
  status(): UpdateStatus
  check(automatic?: boolean): Promise<UpdateStatus>
  download(): Promise<UpdateStatus>
  install(version: string): Promise<UpdateStatus>
  cancel(): Promise<UpdateStatus>
  setPreferences(preferences: UpdatePreferences): Promise<UpdateStatus>
  /** 安装程序启动后应用却没有退出时由主进程调用。 */
  installFailed(): void
  /** 渲染端上报：这扇窗口的保存全部没有完成。 */
  reportDocuments(windowId: number): void
  /** 安装尝试进行期间，先不关最后一扇文档窗口。 */
  holdWindow(windowId: number): boolean
  /** 文档窗口的渲染端就绪。第一次就绪时在后台自动检查，之后下载。 */
  rendererReady(): void
}

/** 把控制器和安装现场装配起来。不含任何 Electron 依赖，单测直接构造环境。 */
export function createUpdateService(environment: UpdateEnvironment): UpdateService {
  const controller = new UpdateController(environment.currentVersion, environment.backend, environment.storage, environment.publish)
  let automaticCheckStarted = false
  // 收拾缓存目录时删掉的会话目录不能是刚开始用的新目录：检查和下载等它收拾完。
  // 安装不用等：只有下载过才可能就绪，而那时早就收拾完了。
  const prepared = (): Promise<unknown> => environment.prepared.catch(() => undefined)
  return {
    status: () => controller.initialStatus(),
    check: (automatic = false) => prepared().then(() => controller.check(automatic)),
    download: () => prepared().then(() => controller.download()),
    install: (version) => controller.install(version, environment.site),
    cancel: () => controller.cancel(),
    setPreferences: async (preferences) => controller.setPreferences(preferences),
    installFailed: () => controller.installFailed(),
    reportDocuments: (windowId) => environment.site.reportDocuments(windowId),
    holdWindow: (windowId) => environment.site.holdWindow(windowId),
    rendererReady: () => {
      // 自动检查只发起一次。没有可用的后端时什么都不做，也就不会有请求。
      if (automaticCheckStarted || !environment.backend) return
      automaticCheckStarted = true
      void environment.prepared
        .then(() => controller.check(true))
        .catch(() => undefined)
    },
  }
}
