import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { NmrPredictor } from '../../packages/core/src/services/nmr/src'

/**
 * A06 云端接缝守门员。
 *
 * A06 已删除未实现的 `RemoteServiceProvider` 直连实现（死代码）：远程预测未来只能经宿主代理
 * 接入（P5），core 中不得重新出现直连实现或生产接线。`NmrPredictorProvider` 的
 * `kind: 'remote'` 端口保留，用于未来由壳层注入受控 provider。
 */
const CORE = path.resolve('packages/core/src')

function coreSources(directory = CORE, files: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const full = path.join(directory, name)
    if (statSync(full).isDirectory()) coreSources(full, files)
    else if (/\.(ts|tsx)$/.test(name)) files.push(full)
  }
  return files
}

describe('远程 NMR 直连实现已移除（A06）', () => {
  it('core 源码不存在 RemoteServiceProvider / remoteProvider 实现或接线', () => {
    const offenders = coreSources().filter((file) => {
      const text = readFileSync(file, 'utf8')
      return /RemoteServiceProvider|remoteProvider/.test(text)
    })
    expect(offenders.map((file) => path.relative(process.cwd(), file))).toEqual([])
  })

  it('NmrPredictor 默认只含本地 provider，远程端口保留但默认不参与排序', () => {
    const predictor = new NmrPredictor()
    expect(predictor.localProvider).toBeDefined()
    // 未注册远程 provider 时，预测仍走本地；preferRemote 不会凭空产生远程能力。
    expect(new NmrPredictor({ preferRemote: true }).localProvider).toBeDefined()
  })

  it('NMR 生产服务模块不注册远程 provider', () => {
    for (const file of [
      'packages/core/src/services/nmr/nmrService.ts',
      'packages/core/src/services/nmr/nmrWorkerClient.ts',
      'packages/core/src/services/nmr/nmr.worker.ts',
    ]) {
      const text = readFileSync(file, 'utf8')
      expect(text).not.toContain('registerProvider')
      expect(text).not.toContain("kind: 'remote'")
    }
  })
})
