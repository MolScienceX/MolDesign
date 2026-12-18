import type { ButtonsConfig } from 'ketcher-react'

export const EDITOR_ENGINE_BASELINE_VERSION = '3.21.0'

/** 构建期由两个壳的 Vite `define` 注入（取自 package-lock.json 的 ketcher-core 实际版本）。 */
declare const __KETCHER_RUNTIME_VERSION__: string

/**
 * 版本哨兵：比较"构建时实际安装的 ketcher 版本"与"我们登记的基线版本"。
 * 不一致时返回中文提示（调用方只提示一次，不阻塞启动）。
 * 参数可注入仅用于单测；生产调用不带参数，读取构建期注入值。
 */
export function verifyEngineVersion(
  runtimeVersion: string | null = typeof __KETCHER_RUNTIME_VERSION__ === 'string' ? __KETCHER_RUNTIME_VERSION__ : null,
): string | null {
  if (!runtimeVersion || runtimeVersion === EDITOR_ENGINE_BASELINE_VERSION) return null
  return `Ketcher 实际版本 ${runtimeVersion} 与基线 ${EDITOR_ENGINE_BASELINE_VERSION} 不一致：请先运行 npm run verify:ketcher 核对上游假设清单（packages/core/src/ketcher/UPSTREAM-ASSUMPTIONS.md），再决定是否更新基线。`
}

export const desktopButtons = {
  open: { hidden: true },
  save: { hidden: true },
  clear: { hidden: true },
  about: { hidden: true },
  help: { hidden: true },
} as ButtonsConfig &
  Record<'open' | 'save' | 'clear' | 'about' | 'help', { hidden: boolean }>
