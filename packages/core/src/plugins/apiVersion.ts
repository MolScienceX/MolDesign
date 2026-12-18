import { apiVersion as SDK_API_VERSION } from '../../../plugin-sdk/src/apiVersion'

/**
 * P0-02：宿主侧 API 版本兼容规则（纯函数）。
 *
 * 兼容策略：主版本必须相等（主版本不兼容直接拒绝）；宿主次版本必须 >= 插件要求的次版本。
 * 补丁版本不参与兼容判断。规则留在宿主，不写进公开 SDK。
 */
export const HOST_PLUGIN_API_VERSION = SDK_API_VERSION

export interface ParsedSemver {
  major: number
  minor: number
  patch: number
}

export function parseSemver(version: string): ParsedSemver | null {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)
  if (!match) return null
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if ([major, minor, patch].some((value) => !Number.isSafeInteger(value))) return null
  return { major, minor, patch }
}

export function isApiVersionCompatible(required: string, host: string = HOST_PLUGIN_API_VERSION): boolean {
  const requiredVersion = parseSemver(required)
  const hostVersion = parseSemver(host)
  if (!requiredVersion || !hostVersion) return false
  if (requiredVersion.major !== hostVersion.major) return false
  return hostVersion.minor >= requiredVersion.minor
}
