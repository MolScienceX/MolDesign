import type { NmrPrediction, Nucleus } from './src'

export type NmrWorkerProgress = 'loading-db' | 'predicting'

type Pending = {
  resolve: (prediction: NmrPrediction) => void
  reject: (error: Error) => void
  onProgress?: (stage: NmrWorkerProgress) => void
}

/** Worker 通道不可用（CSP、协议或运行时限制）：调用方应回退到主线程路径，而不是向用户报错。 */
export class NmrWorkerUnavailable extends Error {
  constructor(message = 'NMR Worker 不可用') {
    super(message)
    this.name = 'NmrWorkerUnavailable'
  }
}

export interface NmrWorkerClient {
  predict(nucleus: Nucleus, structure: string, onProgress?: (stage: NmrWorkerProgress) => void): Promise<NmrPrediction>
  release(nucleus: Nucleus): void
  dispose(): void
}

/** 谱库目录的绝对地址：Worker 内的相对路径会解析到脚本所在目录，必须由主线程显式给出。 */
export function nmrDataBaseUrl(): string {
  if (typeof document === 'undefined') return './nmr-data/'
  return new URL('nmr-data/', document.baseURI).href
}

export function createNmrWorkerClient(): NmrWorkerClient | null {
  if (typeof Worker === 'undefined') return null

  let worker: Worker
  try {
    worker = new Worker(new URL('./nmr.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }

  let nextId = 1
  let dead = false
  const pending = new Map<number, Pending>()

  const failAll = (error: Error) => {
    dead = true
    for (const [id, entry] of pending) {
      pending.delete(id)
      entry.reject(error)
    }
  }

  worker.addEventListener('message', (event: MessageEvent<Record<string, unknown>>) => {
    const data = event.data
    const id = typeof data?.id === 'number' ? data.id : -1
    const entry = pending.get(id)
    if (!entry) return
    if (typeof data.progress === 'string') {
      entry.onProgress?.(data.progress as NmrWorkerProgress)
      return
    }
    pending.delete(id)
    if (typeof data.error === 'string') entry.reject(new Error(data.error))
    else if (data.prediction) entry.resolve(data.prediction as NmrPrediction)
    else entry.reject(new Error('NMR Worker 返回了无效数据'))
  })

  worker.addEventListener('error', () => {
    failAll(new NmrWorkerUnavailable())
    worker.terminate()
  })

  const send = (message: Record<string, unknown>, onProgress?: (stage: NmrWorkerProgress) => void): Promise<NmrPrediction> => {
    if (dead) return Promise.reject(new NmrWorkerUnavailable())
    const id = nextId
    nextId += 1
    return new Promise<NmrPrediction>((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress })
      try {
        worker.postMessage({ id, ...message })
      } catch (error) {
        pending.delete(id)
        reject(error instanceof Error ? error : new NmrWorkerUnavailable())
      }
    })
  }

  return {
    predict: (nucleus, structure, onProgress) =>
      send({ kind: 'predict', nucleus, structure, dataBaseUrl: nmrDataBaseUrl() }, onProgress),
    release: (nucleus) => {
      if (dead) return
      const id = nextId
      nextId += 1
      try {
        worker.postMessage({ id, kind: 'release', nucleus })
      } catch {
        // 释放失败不影响下次预测，最坏情况是多保留一个谱库。
      }
    },
    dispose: () => {
      dead = true
      pending.clear()
      worker.terminate()
    },
  }
}
