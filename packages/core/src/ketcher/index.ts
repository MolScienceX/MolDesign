// upstream-assumption: A-08, A-09, A-10, A-12
//
// 上游 API 白名单：core 其他模块只允许使用以下符号（2026-11-11 按实际使用收敛）。
// 新增使用 = 先在此登记 + 在 UPSTREAM-ASSUMPTIONS.md 补假设条目；tests/unit/ketcherSurface.test.ts
// 会断言这里没有重新出现 `export *`，避免升级 Ketcher 时无声扩大耦合面。
export {
  CoordinateTransformation,
  ElementColor,
  Elements,
  Generics,
  KetSerializer,
  MolSerializer,
  RenderStruct,
  SupportedFormat,
  Vec2,
  findStereoAtoms,
} from 'ketcher-core'
export type { GenericsType, Ketcher, Struct } from 'ketcher-core'
export { exceedsMolfileV2000Limit } from 'ketcher-core'
export { ACS_STYLE_DEFAULT_SETTINGS, Editor as KetcherEditor, Icon, getIconName } from 'ketcher-react'
export type { ButtonsConfig, IconName } from 'ketcher-react'
export { StandaloneStructServiceProvider } from 'ketcher-standalone'
export * from './editorAdapter'
export * from './editorService'
export * from './editorClipboard'
export * from './editorText'
export * from './editorTransform'
export * from './editorAlignment'
export * from './editorCheck'
export * from './editorSelection'
export * from './editorCompatibility'
export * from './editorLocalization'
export * from './renderOptions'
export * from './hitTest'
