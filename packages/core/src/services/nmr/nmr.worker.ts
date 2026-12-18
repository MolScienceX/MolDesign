/**
 * NMR 预测 Worker。
 *
 * 首次 ¹³C 预测要读取约 33 MB 本地谱库并建立 HOSE 查表，放在渲染线程会冻结界面（P1-2）。
 * 这里只做纯计算：不触碰 DOM、不发网络请求以外的任何平台能力，消息协议见 nmrWorkerClient.ts。
 */
import { LocalHoseProvider, NmrPredictor, type HoseDatabase, type NmrPrediction, type Nucleus } from './src'

type PredictRequest = {
  id: number
  kind: 'predict'
  nucleus: Nucleus
  structure: string
  dataBaseUrl: string
}

type ReleaseRequest = { id: number; kind: 'release'; nucleus: Nucleus }

type Request = PredictRequest | ReleaseRequest

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null
  postMessage: (message: unknown) => void
}

// 存 Promise 而不是实例：两个请求同时到达时也只解析一次 33 MB 谱库
const predictors = new Map<Nucleus, Promise<NmrPredictor>>()

async function loadDatabase(nucleus: Nucleus, dataBaseUrl: string): Promise<HoseDatabase> {
  const name = nucleus === '1H' ? 'h1' : 'c13'
  const response = await fetch(`${dataBaseUrl}${name}.hose.json`)
  if (!response.ok) throw new Error(`无法载入本地 ${nucleus} 数据库（${response.status}）`)
  return response.json() as Promise<HoseDatabase>
}

function predictorFor(nucleus: Nucleus, dataBaseUrl: string): Promise<NmrPredictor> {
  const existing = predictors.get(nucleus)
  if (existing) return existing
  const pending = loadDatabase(nucleus, dataBaseUrl).then((database) => new NmrPredictor({
    providers: [new LocalHoseProvider(nucleus === '1H' ? { h1: database } : { c13: database })],
  }))
  predictors.set(nucleus, pending)
  // 只删除自己那次失败：期间若已有 release→重新加载的新 Promise，不能误删新的
  pending.catch(() => {
    if (predictors.get(nucleus) === pending) predictors.delete(nucleus)
  })
  return pending
}

async function handleMessage(event: MessageEvent<Request>): Promise<void> {
  const request = event.data
  if (!request || typeof request.id !== 'number') return
  if (request.kind === 'release') {
    predictors.delete(request.nucleus)
    scope.postMessage({ id: request.id, released: true })
    return
  }
  try {
    const { nucleus, structure, dataBaseUrl } = request
    if (!predictors.has(nucleus)) scope.postMessage({ id: request.id, progress: 'loading-db' })
    const predictor = await predictorFor(nucleus, dataBaseUrl)
    scope.postMessage({ id: request.id, progress: 'predicting' })
    const prediction: NmrPrediction = await predictor.predict({ structure, nucleus })
    scope.postMessage({ id: request.id, prediction })
  } catch (error) {
    scope.postMessage({
      id: request.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

scope.onmessage = (event: MessageEvent<Request>) => {
  void handleMessage(event)
}
