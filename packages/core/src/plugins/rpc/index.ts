/**
 * P0-03：插件 RPC 端口（占位）。
 *
 * P0 不实现 RPC 执行、不创建 Worker/iframe、不解析消息；这里只有类型与“不可用”空实现。
 * P2 才实现独立进程隔离与消息校验（source/origin/插件 id/消息 id）。
 */
export type PluginRpcMethod = string

export interface PluginRpcRequest {
  pluginId: string
  method: PluginRpcMethod
  params: unknown
}

export interface PluginRpcResponse {
  ok: boolean
  result?: unknown
  errorCode?: string
}

export interface PluginRpcBroker {
  /** P0 恒为不可用；调用方必须处理不可用而不是假设插件能执行。 */
  readonly available: boolean
  request(request: PluginRpcRequest): Promise<PluginRpcResponse>
}

export const UNAVAILABLE_PLUGIN_RPC: PluginRpcBroker = {
  available: false,
  request: async () => ({ ok: false, errorCode: 'unavailable' }),
}
