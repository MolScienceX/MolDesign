import { describe, expect, it } from 'vitest'
import { createNmrWorkerClient, nmrDataBaseUrl } from '../../packages/core/src/services/nmr/nmrWorkerClient'

describe('NMR Worker 客户端', () => {
  it('运行时不提供 Worker 时返回 null，由调用方回退主线程', () => {
    expect(typeof Worker).toBe('undefined')
    expect(createNmrWorkerClient()).toBeNull()
  })

  it('提供谱库目录的绝对地址', () => {
    expect(nmrDataBaseUrl().endsWith('/nmr-data/')).toBe(true)
  })
})
