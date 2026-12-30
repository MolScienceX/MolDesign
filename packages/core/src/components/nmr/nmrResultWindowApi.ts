import type { DialogFilter } from '../../platform/types'
import type { Nucleus } from '../../services/nmr/nmrOperation'

/**
 * B7-09B：只读核磁结果窗与主进程之间的最小契约。
 * 由专用 preload（`shells/electron/preload/nmrResultPreload.ts`）注入，
 * 生产 Web 没有这个对象，继续使用工作区内结果窗。
 */
export interface NmrResultWindowInit {
  windowId: number
  nucleus: Nucleus
  /** 打开瞬间的 molfile v2000；窗口结果、峰表、导出和高亮都只对应它。 */
  structure: string
  /** 打开瞬间的编辑器渲染选项；结果窗没有编辑器，但保持来源文档的绘制样式。 */
  options?: Record<string, unknown>
  /** 主窗本次会话的生效语言；结果窗按它初始化，不随后续语言变化改变。 */
  locale?: 'zh-CN' | 'en'
  /** 诊断构建：直接进入失败态，验证失败文案；生产不存在。 */
  failPrediction?: boolean
}

export interface NmrResultWindowSaveTarget {
  path: string
  formatIndex: number
}

export interface NmrResultWindowApi {
  officialPackage: import('../../../../../shared/desktopContracts').OfficialPackage
  temporary: import('../../../../../shared/desktopContracts').TemporaryNmr
  getInit(): Promise<NmrResultWindowInit | null>
  copyText(text: string): Promise<void>
  saveFile(defaultName: string, filters: DialogFilter[]): Promise<NmrResultWindowSaveTarget | null>
  writeFile(filePath: string, content: string, encoding: 'utf8' | 'base64'): Promise<void>
  minimize(): Promise<void>
  maximize(): Promise<void>
  close(): Promise<void>
}
