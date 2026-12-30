/**
 * MolDesign 公开插件 SDK（P0-01）。
 *
 * 第三方未来只依赖本包；这里不得出现 Electron、Ketcher、React、Node 内置模块或宿主内部路径。
 * P0 阶段仅提供类型与纯工具，**不存在插件执行入口**，宿主也不会加载 `entry` 指向的代码。
 */
export { apiVersion } from './apiVersion.js'
export type {
  CommandContribution,
  View3DContribution,
  GeometryExporterContribution,
  PluginContribution,
  PluginManifest,
  PluginPermissionName,
  PluginPermissions,
  TemplateContribution,
} from './manifest.js'
export type { MoleculeBinding, MolecularSource, Conformer, CalculationInput, GeometryExportInput, GeometryExportResult } from './geometry.js'
export { PluginCancelledError, PluginError } from './errors.js'
export type { PluginErrorCode } from './errors.js'

// @experimental 试行，验收前不发布。
export * from './trial.js'
export * from './trialGraphic.js'
export * from './trialView.js'
