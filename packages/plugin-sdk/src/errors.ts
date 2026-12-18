/**
 * 结构化错误：插件与宿主只通过这些 code 通信，不解析错误文案。
 * 取消是正常控制流，使用独立子类，便于宿主区分“用户取消”与真正失败。
 */
export type PluginErrorCode =
  | 'cancelled'
  | 'permission-denied'
  | 'invalid-argument'
  | 'unavailable'
  | 'internal'

export class PluginError extends Error {
  readonly code: PluginErrorCode

  constructor(code: PluginErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'PluginError'
    this.code = code
  }
}

export class PluginCancelledError extends PluginError {
  constructor(message = '操作已取消', options?: { cause?: unknown }) {
    super('cancelled', message, options)
    this.name = 'PluginCancelledError'
  }
}
