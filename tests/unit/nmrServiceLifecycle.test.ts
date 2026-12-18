import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  acquireNmrLease,
  getNmrPredictor,
  releaseNmrDatabase,
  releaseNmrLease,
} from '../../packages/core/src/services/nmr/nmrService'

function installFetch(queue: Array<() => Promise<Response>>) {
  const calls: number[] = []
  vi.stubGlobal('fetch', vi.fn(async () => {
    const index = calls.length
    calls.push(index)
    return queue[index] ? await queue[index]() : { ok: true, json: async () => ({}) } as Response
  }))
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
  // 清理模块内部缓存，避免跨用例串味
  releaseNmrDatabase('1H')
  releaseNmrDatabase('13C')
})

describe('NMR 服务生命周期', () => {
  it('两个 lease 关一个不释放，关第二个才释放谱库', async () => {
    const calls = installFetch([])
    acquireNmrLease('1H', 'win-a')
    acquireNmrLease('1H', 'win-b')

    await getNmrPredictor('1H')
    expect(calls.length).toBe(1)

    releaseNmrLease('1H', 'win-a')
    // 还有 win-b 持有，不应重新加载
    await getNmrPredictor('1H')
    expect(calls.length).toBe(1)

    releaseNmrLease('1H', 'win-b')
    // 最后一个 lease 释放，缓存被清，重新加载一次
    await getNmrPredictor('1H')
    expect(calls.length).toBe(2)
  })

  it('重复 release 不提前归零、不抛错', async () => {
    installFetch([])
    acquireNmrLease('1H', 'win-a')
    releaseNmrLease('1H', 'win-a')
    expect(() => releaseNmrLease('1H', 'win-a')).not.toThrow()
    // 从未 acquire 的 lease 释放也安全
    expect(() => releaseNmrLease('1H', 'never-acquired')).not.toThrow()
  })

  it('重试的旧 attempt release 不影响新 attempt 持有的谱库', async () => {
    const calls = installFetch([])
    acquireNmrLease('1H', 'win:0') // 旧 attempt
    acquireNmrLease('1H', 'win:1') // 重试后的新 attempt

    await getNmrPredictor('1H')
    expect(calls.length).toBe(1)

    // 旧 attempt 的延迟 cleanup 释放：新 attempt 仍持有，不得卸载谱库、不得重新 fetch
    releaseNmrLease('1H', 'win:0')
    await getNmrPredictor('1H')
    expect(calls.length).toBe(1)

    // 最后持有者释放后才会重新加载
    releaseNmrLease('1H', 'win:1')
    await getNmrPredictor('1H')
    expect(calls.length).toBe(2)
  })

  it('release 后旧加载迟到失败不删除新加载的 Promise', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((resolve) => { releaseGate = resolve })
    const calls = installFetch([
      // 第一次加载：挂起，直到手动放行后才失败（模拟迟到失败）
      () => gate.then(() => Promise.reject(new Error('第一次加载失败'))) as unknown as Promise<Response>,
      // 第二次加载成功
      () => Promise.resolve({ ok: true, json: async () => ({}) } as Response),
    ])

    const first = getNmrPredictor('1H') // fetch1 挂起
    releaseNmrDatabase('1H')            // 最后一个 lease 释放，删除 pending
    const second = getNmrPredictor('1H') // fetch2 成功
    await expect(second).resolves.toBeDefined()
    releaseGate()                       // 放行第一次加载的迟到失败
    await first.catch(() => {})         // 旧失败 settle：身份不匹配，不应删除 second
    const third = getNmrPredictor('1H')
    expect(third).toBe(second)
    expect(calls.length).toBe(2)
  })
})
