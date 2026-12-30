declare const __NMR_RELEASE_VERSION__: string
import { officialNmr, type Input } from './provider'

self.onmessage = async ({ data }: MessageEvent<Input & { id: number }>) => {
  try {
    const result = await officialNmr.run(data, { checkCancelled() {}, reportProgress() {} })
    self.postMessage({ ...result, packageVersion: __NMR_RELEASE_VERSION__, id: data.id })
  } catch {
    self.postMessage({ id: data.id, error: 'unavailable' })
  }
}
