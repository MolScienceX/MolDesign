/**
 * S04-01：构建期常量（由 electron-vite 的 define 注入）。
 *
 * 单一来源：`shells/electron/electron.vite.config.ts` 读取 `MOLDESIGN_BUILD_DIAGNOSTICS`，
 * 生产构建注入 `false`、诊断构建注入 `true`。业务代码只能读这个常量，
 * 不得自行判断 `app.isPackaged` 或环境变量来决定是否开放诊断能力。
 */
declare const __BUILD_DIAGNOSTICS__: boolean

/** 生产构建为 false（DCE 后诊断分支与通道字符串消失）；诊断测试构建为 true。 */
export const BUILD_DIAGNOSTICS: boolean = __BUILD_DIAGNOSTICS__
