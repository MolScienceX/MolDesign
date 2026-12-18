import type { NmrResultWindowApi } from '../../../packages/core/src/components/nmr/nmrResultWindowApi'

declare global {
  interface Window {
    /** 只有只读核磁结果窗的专用 preload 会注入；主窗为 undefined。 */
    nmrResultApi?: NmrResultWindowApi
  }
}

export {}
