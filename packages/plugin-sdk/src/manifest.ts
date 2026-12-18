/**
 * 插件 manifest 与贡献点的**公开类型**。这里只有类型，校验（未知字段、路径穿越、
 * 版本兼容、权限默认值）由宿主 `packages/core/src/plugins/` 实现，不进入 SDK。
 */

export type PluginPermissionName =
  | 'documentRead'
  | 'documentWrite'
  | 'clipboard'
  | 'storage'
  | 'network'
  | 'ai'

export interface PluginPermissions {
  /** 读取当前文档内容（只读）。默认 false。 */
  documentRead?: boolean
  /** 通过宿主写入门修改文档（必须再经用户确认）。默认 false。 */
  documentWrite?: boolean
  /** 读写宿主剪贴板。默认 false。 */
  clipboard?: boolean
  /** 插件作用域持久化存储。默认 false。 */
  storage?: boolean
  /** 允许经宿主代理访问的 HTTPS 域名（规范化、精确匹配）。默认空数组。 */
  network?: string[]
  /** 使用宿主 AI Broker（仍需账号与配额）。默认 false。 */
  ai?: boolean
}

export interface TemplateContribution {
  type: 'template'
  id: string
  name: string
  category: string
  /** 相对插件包的模板文件路径；不得为绝对路径或包含 `..`。 */
  file: string
  keywords?: string[]
}

export interface CommandContribution {
  type: 'command'
  id: string
  title: string
}

export interface View3DContribution {
  type: 'view3d'
  id: string
  title: string
}
export interface GeometryExporterContribution {
  type: 'geometry-exporter'
  id: string
  title: string
  /** Lowercase file suffixes without a dot, e.g. gjf and com for Gaussian input. */
  extensions: string[]
}
export type PluginContribution = TemplateContribution | CommandContribution | View3DContribution | GeometryExporterContribution

export interface PluginManifest {
  /** 反向域名风格唯一标识，例如 `example.templates`。 */
  id: string
  name: string
  /** 插件包版本（semver）。 */
  version: string
  /** 所依赖的 SDK API 版本；宿主按主版本做兼容判断。 */
  apiVersion: string
  publisher: string
  description?: string
  /** 代码入口；P1 数据包禁止该字段。 */
  entry?: string
  contributions?: PluginContribution[]
  permissions?: PluginPermissions
}
