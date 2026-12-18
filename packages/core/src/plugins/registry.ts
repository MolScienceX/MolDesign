import type { PluginManifest } from '../../../plugin-sdk/src/manifest'

/**
 * P0-03：插件宿主注册表（惰性端口）。
 *
 * P0 只定义状态与端口，**不执行任何第三方代码**：
 * - 允许状态：installed / enabled / disabled / error；
 * - 没有 `running`（P0 不加载代码），也没有安装/更新/卸载实现（P1 才做）；
 * - 仓储端口由未来壳层实现；P0 提供始终返回空列表的空实现；
 * - 删除/不配置仓储时，应用启动与现有 UI 完全不变。
 */
export type PluginState = 'installed' | 'enabled' | 'disabled' | 'error'

export const PLUGIN_STATES: readonly PluginState[] = ['installed', 'enabled', 'disabled', 'error']

export interface PluginSummary {
  id: string
  version: string
  publisher: string
  name: string
  state: PluginState
  /** 校验失败时的稳定错误码（state=error 时存在）。 */
  errorCode?: string
}

/** 插件包仓储端口：P1 由 Electron 壳实现（userData/plugins），P0 为空实现。 */
export interface PluginPackageRepository {
  list(): Promise<PluginSummary[]>
}

export const EMPTY_PLUGIN_REPOSITORY: PluginPackageRepository = {
  list: async () => [],
}

export interface PluginHostCapabilities {
  pluginData: boolean
  pluginCode: boolean
  pluginNetwork: boolean
  identity: boolean
}

/**
 * 从平台能力解析插件宿主能力：缺省一律 false（P0 不开放任何插件能力）。
 * 显式传入 false/undefined 都不会被放宽。
 */
export function resolvePluginHostCapabilities(
  capabilities: { pluginData?: boolean; pluginCode?: boolean; pluginNetwork?: boolean; identity?: boolean },
): PluginHostCapabilities {
  return {
    pluginData: capabilities.pluginData === true,
    pluginCode: capabilities.pluginCode === true,
    pluginNetwork: capabilities.pluginNetwork === true,
    identity: capabilities.identity === true,
  }
}

/** 只读注册表：包装仓储并保证 P0 没有执行/启用动作。 */
export class PluginRegistry {
  private readonly repository: PluginPackageRepository

  constructor(repository: PluginPackageRepository = EMPTY_PLUGIN_REPOSITORY) {
    this.repository = repository
  }

  /** 当前可用插件摘要；P0 空仓储固定返回空数组。 */
  async list(): Promise<PluginSummary[]> {
    return this.repository.list()
  }

  /** P0 只按 id 查询摘要，不返回任何可执行句柄。 */
  async get(id: string): Promise<PluginSummary | undefined> {
    const plugins = await this.list()
    return plugins.find((plugin) => plugin.id === id)
  }

  /** P0 明确不提供启用/执行入口；未来启用也必须重新校验 manifest 与权限。 */
  canExecute(): false {
    return false
  }

  /** 校验通过的 manifest 只允许作为元数据存在，不能借注册表启动代码。 */
  static describe(manifest: PluginManifest): { id: string; version: string; publisher: string } {
    return { id: manifest.id, version: manifest.version, publisher: manifest.publisher }
  }
}
