/**
 * SDK 公开 API 版本。宿主与插件都按此字段做兼容判断；
 * 主版本不兼容时宿主必须直接拒绝加载（校验逻辑在宿主侧，不在 SDK）。
 */
export const apiVersion = '1.1.0'
