import { editorService } from '../../ketcher/editorService'
import { emitShellEvent } from '../commands/shellEvents'
import type { Nucleus } from './nmrOperation'

export type NmrProgressStage = 'loading-db' | 'predicting'

let queue: Promise<unknown> = Promise.resolve()

/** 用窗口自己的结构快照再开另一核种窗口；绝不再读当前选区。 */
export function requestNmrWindow(nucleus: Nucleus, structure: string): void {
  emitShellEvent('nmr:open-structure', { nucleus, structure })
}

/** 打开窗口瞬间捕获当前选区结构（molfile v2000）；预测不再依赖活动编辑器。 */
export async function captureNmrStructure(): Promise<string> {
  return nmrMolfileFromKet(editorService.captureNmrKet())
}

declare const __BUILD_DIAGNOSTICS__: boolean

/**
 * B7-09B-R2：转换延迟只存在于诊断构建。生产构建把 __BUILD_DIAGNOSTICS__ 置为 false，
 * 该分支连同全局变量名一起被 DCE 掉，普通产物不提供注入入口。
 */
function conversionDelayMs(): number {
  if (!__BUILD_DIAGNOSTICS__) return 0
  const delay = (globalThis as { __MOLDESIGN_DIAG_NMR_CONVERT_DELAY__?: unknown }).__MOLDESIGN_DIAG_NMR_CONVERT_DELAY__
  return typeof delay === 'number' && Number.isFinite(delay) && delay > 0 ? delay : 0
}

/**
 * B7-09B：把已经定格的 KET 转成 molfile。诊断构建可注入转换延迟，复现转换期间切稿的竞态。
 */
export async function nmrMolfileFromKet(ket: string): Promise<string> {
  const delay = conversionDelayMs()
  if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay))
  return editorService.getMolfileFromKet(ket, 'v2000')
}

/** 最近一次预测实际走的通道：独立工作线程。写入 DOM 便于诊断与 E2E 断言。 */
export function recordTransport(transport: 'worker'): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.nmrTransport = transport
}

/**
 * 串行队列：多个窗口同时请求时依次计算，避免同一 Worker 并发解析 33 MB 谱库。
 * 队列只保证顺序，不取消任务——窗口关闭后结果由调用方丢弃。
 */
export function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => undefined)
  return run
}
