import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildContributionIndex,
  EMPTY_PLUGIN_REPOSITORY,
  PLUGIN_STATES,
  PluginRegistry,
  resolvePluginHostCapabilities,
  UNAVAILABLE_PLUGIN_RPC,
  type PluginSummary,
} from '../../packages/core/src/plugins'

/**
 * P0-03：惰性插件宿主端口。
 * 只证明“默认没有插件、没有执行入口、启动/UI 不变”，不启动任何第三方代码。
 */
const SAMPLE: PluginSummary[] = [
  { id: 'example.templates', version: '0.1.0', publisher: 'example', name: '示例', state: 'installed' },
]

describe('插件注册表（P0-03）', () => {
  it('空仓储固定返回空列表，get 返回 undefined', async () => {
    const registry = new PluginRegistry()
    await expect(registry.list()).resolves.toEqual([])
    await expect(registry.get('missing')).resolves.toBeUndefined()
    await expect(EMPTY_PLUGIN_REPOSITORY.list()).resolves.toEqual([])
  })

  it('仓储摘要只读映射，get 按 id 查询', async () => {
    const registry = new PluginRegistry({ list: async () => [...SAMPLE] })
    await expect(registry.list()).resolves.toEqual(SAMPLE)
    await expect(registry.get('example.templates')).resolves.toEqual(SAMPLE[0])
    await expect(registry.get('other.plugin')).resolves.toBeUndefined()
  })

  it('P0 没有 running 状态，也不提供执行入口', () => {
    expect(PLUGIN_STATES).toEqual(['installed', 'enabled', 'disabled', 'error'])
    expect(PLUGIN_STATES).not.toContain('running')
    expect(new PluginRegistry().canExecute()).toBe(false)
  })

  it('describe 只返回元数据，不返回 entry 或可执行句柄', () => {
    const described = PluginRegistry.describe({
      id: 'example.templates',
      name: '示例',
      version: '0.1.0',
      apiVersion: '1.0.0',
      publisher: 'example',
      entry: 'dist/entry.js',
    })
    expect(described).toEqual({ id: 'example.templates', version: '0.1.0', publisher: 'example' })
    expect(JSON.stringify(described)).not.toContain('entry')
  })
})

describe('插件能力解析（P0-03）', () => {
  it('缺省能力一律 false，不因对象缺字段而放宽', () => {
    expect(resolvePluginHostCapabilities({})).toEqual({
      pluginData: false,
      pluginCode: false,
      pluginNetwork: false,
      identity: false,
    })
    expect(resolvePluginHostCapabilities({ pluginData: true, pluginCode: true, pluginNetwork: true, identity: true })).toEqual({
      pluginData: true,
      pluginCode: true,
      pluginNetwork: true,
      identity: true,
    })
  })

  it('PlatformCapabilities 的插件字段是可选的，旧平台对象无需改动即可通过类型检查', () => {
    const legacyCapabilities: import('../../packages/core/src/platform/types').PlatformCapabilities = {
      fileSystem: false,
      nativeDialogs: false,
      officeStaticCopy: false,
      officeOle: false,
      recentFiles: true,
      windowControls: false,
      diagnosticIpc: false,
    }
    expect(resolvePluginHostCapabilities(legacyCapabilities)).toEqual({
      pluginData: false,
      pluginCode: false,
      pluginNetwork: false,
      identity: false,
    })
  })
})

describe('贡献点只读索引（P0-03）', () => {
  it('按插件与类型索引，不改写贡献点', () => {
    const index = buildContributionIndex([
      {
        manifest: {
          id: 'a.plugin',
          name: 'A',
          version: '0.1.0',
          apiVersion: '1.0.0',
          publisher: 'a',
          contributions: [
            { type: 'template', id: 'benzene', name: '苯', category: 'Rings', file: 'templates/benzene.ket' },
            { type: 'command', id: 'run', title: '运行' },
          ],
        },
        permissions: {
          documentRead: false,
          documentWrite: false,
          clipboard: false,
          storage: false,
          network: [],
          ai: false,
        },
      },
    ])
    expect(index.all()).toHaveLength(2)
    expect(index.forPlugin('a.plugin')).toHaveLength(2)
    expect(index.templates()).toHaveLength(1)
    expect(index.templates()[0].contribution.type).toBe('template')
  })
})

describe('RPC 端口（P0-03）', () => {
  it('P0 的 RPC 恒不可用，不执行任何请求', async () => {
    expect(UNAVAILABLE_PLUGIN_RPC.available).toBe(false)
    await expect(UNAVAILABLE_PLUGIN_RPC.request({ pluginId: 'x', method: 'run', params: null })).resolves.toEqual({
      ok: false,
      errorCode: 'unavailable',
    })
  })
})

describe('P0 不新增插件 UI（P0-03）', () => {
  it('业务组件与 App 不引用 plugins 目录（无插件管理菜单/按钮）', () => {
    const root = path.resolve('packages/core/src')
    const offenders: string[] = []
    const walk = (directory: string): void => {
      for (const name of readdirSync(directory)) {
        const full = path.join(directory, name)
        if (full.endsWith(`${path.sep}plugins`)) continue
        if (statSync(full).isDirectory()) {
          walk(full)
          continue
        }
        if (!/\.(ts|tsx)$/.test(name)) continue
        const text = readFileSync(full, 'utf8')
        if (/from\s+['"].*\/plugins['"]|from\s+['"].*\/plugins\//.test(text)) {
          offenders.push(path.relative(process.cwd(), full))
        }
      }
    }
    walk(root)
    expect(offenders).toEqual([])
  })
})
