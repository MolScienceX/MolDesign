import type { UpdateFailure, UpdateReason } from '../../../../shared/softwareUpdates'
import { UpdateBackendError, type WindowsUpdateBackend } from './windowsUpdateBackend'
import { UpdateAttemptError, type ReadyInstaller, type UpdateBackend } from './updateController'

// 后端的每个失败原因都得是渲染端认识的原因；少一个这里就通不过类型检查。
const reasonOf = (failure: UpdateBackendError['failure']): UpdateReason => failure

/** 把后端的失败换成只带枚举的错误。环节由调用处决定；后端的原始说明不带出来，里面可能有本地路径。 */
function translate(error: unknown, failure: UpdateFailure): UpdateAttemptError {
  if (error instanceof UpdateAttemptError) return error
  if (error instanceof UpdateBackendError) return new UpdateAttemptError(error.failure === 'busy' ? 'busy' : failure, reasonOf(error.failure))
  return new UpdateAttemptError(failure, 'internal')
}

/**
 * 让控制器能直接用 R4 的下载后端。控制器只看到候选版本、进度和就绪包的版本与路径；
 * 安装程序由 launch 启动，它只在最后复验的回调里被调用。
 */
export function adaptWindowsUpdateBackend(backend: WindowsUpdateBackend, launch: (installer: ReadyInstaller) => Promise<void>): UpdateBackend {
  return {
    async check() {
      const result = await backend.check().catch((error: unknown) => { throw translate(error, 'check') })
      if (result.status === 'available') return { version: result.version, ...(result.releaseNotes === undefined ? {} : { releaseNotes: result.releaseNotes }) }
      // 当前已是最新：没有候选，也就不会请求安装包
      if (result.status === 'current') return undefined
      throw new UpdateAttemptError('check', reasonOf(result.failure))
    },
    async download(progress) {
      const result = await backend.download(progress).catch((error: unknown) => { throw translate(error, 'download') })
      if (result.status !== 'ready') throw new UpdateAttemptError('download', reasonOf(result.failure))
    },
    async verify(version) {
      await backend.verify(version).catch((error: unknown) => { throw translate(error, 'download') })
    },
    async withReadyInstaller(version, use) {
      try {
        return await backend.withReadyInstaller(version, (installer) => use({ version: installer.version, path: installer.path }))
      } catch (error) {
        throw translate(error, 'install')
      }
    },
    launch,
  }
}
