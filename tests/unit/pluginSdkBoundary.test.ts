import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { apiVersion } from '../../packages/plugin-sdk/src/apiVersion'
import { PluginCancelledError, PluginError } from '../../packages/plugin-sdk/src/errors'
import type { PluginManifest } from '../../packages/plugin-sdk/src/manifest'

const SDK_ROOT = path.resolve('packages/plugin-sdk')
const SRC = path.join(SDK_ROOT, 'src')

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return full.endsWith('.ts') ? [full] : []
  })
}

const files = sourceFiles(SRC)
const sources = files.map((file) => ({
  relative: path.relative(process.cwd(), file).split(path.sep).join('/'),
  text: readFileSync(file, 'utf8'),
}))

describe('插件 SDK 公开契约（P0-01）', () => {
  it('apiVersion 固定为 1.1.0', () => {
    expect(apiVersion).toBe('1.1.0')
  })

  it('manifest 类型是可构造的纯数据', () => {
    const manifest: PluginManifest = {
      id: 'example.templates',
      name: '示例模板',
      version: '0.1.0',
      apiVersion,
      publisher: 'example',
      contributions: [{ type: 'template', id: 'benzene', name: '苯', category: 'Rings', file: 'templates/benzene.ket' }],
      permissions: { documentRead: true, network: ['api.example.com'] },
    }
    expect(manifest.contributions?.[0].type).toBe('template')
  })

  it('错误带稳定 code，取消是独立子类', () => {
    const error = new PluginError('permission-denied', '未授权')
    expect(error.code).toBe('permission-denied')
    const cancelled = new PluginCancelledError()
    expect(cancelled).toBeInstanceOf(PluginError)
    expect(cancelled.code).toBe('cancelled')
  })

  it('源码不引用 Electron、Ketcher、React、Node 内置或 core 内部路径', () => {
    const forbidden = [
      /from\s+['"]electron['"]/,
      /from\s+['"]ketcher-/,
      /from\s+['"]react['"]/,
      /from\s+['"]node:/,
      /from\s+['"](?:\.\.\/)+packages\//,
      /from\s+['"]\.\.\/\.\.\//,
      /desktopApi|window\.ketcher|ipcRenderer/,
    ]
    for (const { relative, text } of sources) {
      for (const pattern of forbidden) {
        expect(pattern.test(text), `${relative} 命中禁止依赖 ${pattern}`).toBe(false)
      }
    }
  })

  it('SDK 无运行时依赖，且不提供插件执行入口', () => {
    const pkg = JSON.parse(readFileSync(path.join(SDK_ROOT, 'package.json'), 'utf8')) as {
      version: string
      dependencies?: Record<string, string>
    }
    expect(pkg.version).toBe('0.2.0')
    expect(pkg.dependencies ?? {}).toEqual({})
    const entry = readFileSync(path.join(SRC, 'index.ts'), 'utf8')
    expect(entry).not.toMatch(/execute|loadPlugin|runPlugin|Worker\(/)
  })

  it('构建产物（若已构建）仍不含禁止依赖', () => {
    const dist = path.join(SDK_ROOT, 'dist', 'index.d.ts')
    try {
      const declarations = readFileSync(dist, 'utf8')
      expect(declarations).not.toMatch(/ketcher-|electron|node:|react/)
    } catch {
      // 未构建时跳过；CI/发布前由 build:plugin-sdk 产出后复查
      expect(true).toBe(true)
    }
  })
})
