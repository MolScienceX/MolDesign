/**
 * 生产构建只注册本地 HOSE 提供者：远程预测接口是登记在案的云端接缝
 * 默认禁用、此处不接线。
 * 未来接入远程 NMR 服务的前提：用户显式授权 + 隐私评审 + capabilities 门控；
 * 在此之前任何"接通远程"的改动都视为破坏，由 tests/unit/nmrRemoteGate.test.ts 拦截。
 */
import { LocalHoseProvider, NmrPredictor, type HoseDatabase, type NmrPrediction, type Nucleus } from './src'
import { editorService } from '../../ketcher/editorService'
import { emitShellEvent } from '../commands/shellEvents'
import {
  NmrWorkerUnavailable,
  createNmrWorkerClient,
  type NmrWorkerClient,
  type NmrWorkerProgress,
} from './nmrWorkerClient'

const predictors = new Map<Nucleus, Promise<NmrPredictor>>()

/** 载入谱库 / 计算两阶段进度，供弹窗显示"正在做什么"，避免看起来卡死。 */
export type NmrProgressStage = NmrWorkerProgress

export type NmrProgressHandler = (stage: NmrProgressStage) => void

async function loadDatabase(nucleus: Nucleus): Promise<HoseDatabase> {
  const name = nucleus === '1H' ? 'h1' : 'c13'
  const response = await fetch(`./nmr-data/${name}.hose.json`)
  if (!response.ok) throw new Error(`无法载入本地 ${nucleus} 数据库（${response.status}）`)
  return response.json() as Promise<HoseDatabase>
}

export function getNmrPredictor(nucleus: Nucleus): Promise<NmrPredictor> {
  let pending = predictors.get(nucleus)
  if (!pending) {
    pending = loadDatabase(nucleus).then((database) => new NmrPredictor({
      providers: [new LocalHoseProvider(nucleus === '1H' ? { h1: database } : { c13: database })],
    }))
    predictors.set(nucleus, pending)
    // 只删除自己那次失败：release 后重开的新 Promise 不会被旧加载的迟到失败误删。
    pending.catch(() => {
      if (predictors.get(nucleus) === pending) predictors.delete(nucleus)
    })
  }
  return pending
}

let client: NmrWorkerClient | null | undefined
let workerFailures = 0
const MAX_WORKER_FAILURES = 2

function workerClient(): NmrWorkerClient | null {
  if (workerFailures >= MAX_WORKER_FAILURES) return null
  if (client === undefined) client = createNmrWorkerClient()
  return client
}

/** 释放指定核种的本地谱库（Worker 与主线程回退路径同时处理），避免 6–33 MB JSON 长期常驻。 */
export function releaseNmrDatabase(nucleus: Nucleus): void {
  predictors.delete(nucleus)
  client?.release(nucleus)
}

/**
 * 谱库按 lease 计数管理：每个 NMR 窗口 acquire 一次；最后一个持有者 release 时才真正释放谱库。
 * 不能用窗口数量直接 release——窗口在队列等待/计算期间关闭，必须先等自己的预测 settle 再释放。
 */
const leases = new Map<Nucleus, Set<string>>()

export function acquireNmrLease(nucleus: Nucleus, leaseId: string): void {
  const group = leases.get(nucleus) ?? new Set<string>()
  group.add(leaseId)
  leases.set(nucleus, group)
}

export function releaseNmrLease(nucleus: Nucleus, leaseId: string): void {
  const group = leases.get(nucleus)
  if (!group?.delete(leaseId)) return // 重复或从未 acquire：忽略，不归零
  if (group.size === 0) {
    leases.delete(nucleus)
    releaseNmrDatabase(nucleus)
  }
}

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

/** 最近一次预测实际走的通道：worker（首选）或 main（回退）。写入 DOM 便于诊断与 E2E 断言。 */
export function recordTransport(transport: 'worker' | 'main'): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.nmrTransport = transport
}

/**
 * 串行队列：多个窗口同时请求时依次计算，避免同一 Worker 并发解析 33 MB 谱库。
 * 队列只保证顺序，不取消任务——窗口关闭后结果由调用方丢弃。
 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => undefined)
  return run
}

export function predictNmr(
  nucleus: Nucleus,
  structure: string,
  onProgress: NmrProgressHandler = () => {},
): Promise<NmrPrediction> {
  return enqueue(async () => {
    // 首选 Worker：33 MB 谱库解析与查表不占用渲染线程。不可用时静默回退主线程，行为与 1.6.1 一致。
    const worker = workerClient()
    if (worker) {
      try {
        const prediction = await worker.predict(nucleus, structure, onProgress)
        recordTransport('worker')
        return prediction
      } catch (error) {
        if (!(error instanceof NmrWorkerUnavailable)) throw error
        workerFailures += 1
        client = null
      }
    }

    recordTransport('main')
    onProgress('loading-db')
    const predictor = await getNmrPredictor(nucleus)
    onProgress('predicting')
    return await predictor.predict({ structure, nucleus })
  })
}
