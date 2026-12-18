import type { IncomingMessage, Net } from 'electron'
import type { UpdateFetch, UpdateFetchResponse } from './windowsUpdateBackend'

/**
 * 用 Electron 的网络栈发更新请求：走系统的代理和证书校验，不放宽任何一项。
 *
 * 实测 Electron 45：`net.fetch` 在 `redirect: 'manual'` 下遇到跳转直接以
 * `Redirect was cancelled` 拒绝，拿不到状态码和 Location。`net.request` 没有
 * 能拦住跳转的选项（类型定义里也没有这个选项）：服务端返回 3xx 时先发 `redirect`
 * 事件，回调返回后请求会自己去跟随跳转，服务端能收到跳转目标。能用的只有一点：
 * 在 `redirect` 回调里同步 `abort()` 才不跟随。所以这里把跳转交给后端判断，
 * 由后端决定是否向已批准的源另发请求。
 */
export function createElectronUpdateFetch(net: Pick<Net, 'request'>): UpdateFetch {
  return (url, init) => new Promise<UpdateFetchResponse>((resolve, reject) => {
    const request = net.request({ method: 'GET', url: url.href, credentials: 'omit', useSessionCookies: false })
    for (const [name, value] of Object.entries(init.headers)) request.setHeader(name, value)
    let settled = false
    const stop = (error: unknown): void => {
      if (!settled) {
        settled = true
        reject(error)
      }
    }
    const onAbort = (): void => request.abort()
    init.signal.addEventListener('abort', onAbort, { once: true })
    if (init.signal.aborted) onAbort()

    request.on('redirect', (statusCode, _method, _redirectUrl, headers) => {
      if (settled) return
      settled = true
      const location = Object.entries(headers).find(([name]) => name.toLowerCase() === 'location')
      // 必须在这里同步中止：回调返回之后 Electron 就会自己去跟随跳转
      request.abort()
      resolve({
        status: statusCode, url: '', redirected: false, body: null,
        getHeader: (name) => name.toLowerCase() === 'location' && location ? location[1].join(', ') : null,
      })
    })

    request.on('response', (response: IncomingMessage) => {
      if (settled) return
      settled = true
      const headers = new Headers()
      for (const [name, value] of Object.entries(response.headers)) {
        for (const item of [value].flat()) headers.append(name, item)
      }
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          response.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)))
          response.on('end', () => controller.close())
          response.on('aborted', () => controller.error(new Error('response aborted')))
          response.on('error', (error) => controller.error(error))
        },
        // 后端读到上限会取消正文：底层请求随之中止，不再往下读
        cancel: () => { request.abort() },
      })
      resolve({ status: response.statusCode, url: '', redirected: false, body, getHeader: (name) => headers.get(name) })
    })

    request.on('error', stop)
    // 为跳转或取消正文而主动中止时已经定了结果，这里的 abort 不会再改变什么
    request.on('abort', () => stop(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })))
    request.end()
  })
}
