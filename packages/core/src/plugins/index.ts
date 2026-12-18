/**
 * P0-02：插件宿主校验入口（只做 manifest/权限校验，不加载任何插件代码）。
 *
 * 未来宿主注册表（P0-03）从这里取校验结果；P0 阶段没有任何插件执行入口。
 */
export {
  HOST_PLUGIN_API_VERSION,
  isApiVersionCompatible,
  parseSemver,
  type ParsedSemver,
} from './apiVersion'
export {
  emptyPermissions,
  isNormalizedDomain,
  KNOWN_PERMISSION_NAMES,
  normalizePermissions,
  type KnownPermissionName,
  type NormalizedPermissions,
  type PermissionIssue,
  type PermissionValidation,
} from './permissions'
export {
  isSafeRelativePath,
  validatePluginManifest,
  type ManifestError,
  type ManifestErrorCode,
  type ManifestValidation,
} from './manifest'
export {
  EMPTY_PLUGIN_REPOSITORY,
  PLUGIN_STATES,
  PluginRegistry,
  resolvePluginHostCapabilities,
  type PluginHostCapabilities,
  type PluginPackageRepository,
  type PluginState,
  type PluginSummary,
} from './registry'
export {
  buildContributionIndex,
  type ContributionIndex,
  type IndexedContribution,
} from './contributions'
export {
  UNAVAILABLE_PLUGIN_RPC,
  type PluginRpcBroker,
  type PluginRpcRequest,
  type PluginRpcResponse,
} from './rpc'
