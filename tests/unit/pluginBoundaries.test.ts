import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { validatePluginManifest } from '../../packages/core/src/plugins'

/**
 * P0-04：插件架构边界静态检查。
 *
 * 目标：防止后续代码绕过边界（SDK→core、core→shells、业务→plugin-host、core 直连网络）。
 * 网络豁免必须逐文件、逐行登记，且只允许既有本地静态资源加载。
 */
const CORE = path.resolve('packages/core/src')
const SHELLS = path.resolve('shells')
const SDK = path.resolve('packages/plugin-sdk/src')

function walk(directory: string, files: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const full = path.join(directory, name)
    if (statSync(full).isDirectory()) walk(full, files)
    else if (/\.(ts|tsx)$/.test(name)) files.push(full)
  }
  return files
}

function relative(full: string): string {
  return path.relative(process.cwd(), full).split(path.sep).join('/')
}

describe('插件架构边界（P0-04）', () => {
  it('SDK 不依赖 core、shells、Electron、Ketcher 或 Node', () => {
    for (const file of walk(SDK)) {
      const text = readFileSync(file, 'utf8')
      expect(relative(file)).not.toMatch(/packages\/core|shells\//)
      expect(text).not.toMatch(/from\s+['"](?:electron|ketcher-|node:)/)
    }
  })

  it('core 不 import shells；desktopApi 只允许出现在平台适配层', () => {
    for (const file of walk(CORE)) {
      const text = readFileSync(file, 'utf8')
      const rel = relative(file)
      const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
      function visit(node: ts.Node) {
        const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            ? node.arguments[0] : undefined
        if (specifier && ts.isStringLiteralLike(specifier)) {
          const target = path.resolve(path.dirname(file), specifier.text)
          expect(target.startsWith(SHELLS + path.sep), rel + ' 引入具体平台壳').toBe(false)
        }
        ts.forEachChild(node, visit)
      }
      visit(tree)
      expect(text, rel + ' 直接访问 desktopApi').not.toMatch(/window\.desktopApi/)
    }
  })

  it('插件宿主/业务组件不 import ketcher-*，也不存在 plugin-host 目录', () => {
    const pluginsRoot = path.join(CORE, 'plugins')
    for (const file of walk(pluginsRoot)) {
      const text = readFileSync(file, 'utf8')
      expect(text).not.toMatch(/from\s+['"]ketcher-/)
      expect(text).not.toMatch(/window\.desktopApi|ipcRenderer|electron/)
    }
    expect(existsSync(path.join(SHELLS, 'electron', 'plugin-host'))).toBe(false)
  })

  it('core 直连网络调用逐文件逐行登记，只允许既有本地静态资源', () => {
    const allowed: Record<string, Record<number, string>> = {
      'packages/core/src/services/nmr/nmrService.ts': { 26: '本地静态谱库 ./nmr-data/*.hose.json' },
      'packages/core/src/services/nmr/nmr.worker.ts': { 31: 'Worker 内加载本地静态谱库' },
      'packages/core/src/services/nmr/src/index.ts': { 19: '注释中的平台接口示例，不是实际调用' },
    }
    const offenders: string[] = []
    for (const file of walk(CORE)) {
      const rel = relative(file)
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
        const lineNumber = index + 1
        if (/\bfetch\(|XMLHttpRequest|new WebSocket|navigator\.sendBeacon/.test(line)) {
          if (!allowed[rel]?.[lineNumber]) offenders.push(`${rel}:${lineNumber}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('主进程不读取插件目录（P0 无安装、无执行）', () => {
    for (const file of walk(path.join(SHELLS, 'electron'))) {
      const text = readFileSync(file, 'utf8')
      expect(relative(file)).not.toMatch(/plugin-host/)
      expect(text).not.toMatch(/userData[^\n]*plugins|plugins[^\n]*userData/)
    }
  })

  it('损坏 manifest 在无插件宿主时也只返回稳定错误码', () => {
    for (const broken of [
      { id: 'x', name: '坏包', version: '0.1.0', apiVersion: '1.0.0', publisher: 'p' },
      { id: 'bad..id', name: '坏包', version: '0.1.0', apiVersion: '1.0.0', publisher: 'p' },
      { id: 'ok.plugin', name: '坏包', version: '0.1.0', apiVersion: '9.0.0', publisher: 'p' },
      { id: 'ok.plugin', name: '坏包', version: '0.1.0', apiVersion: '1.0.0', publisher: 'p', entry: '../x.js' },
    ]) {
      const result = validatePluginManifest(broken)
      expect(result.ok).toBe(false)
      if (result.ok) continue
      for (const error of result.errors) {
        expect(error.code).toMatch(/^[a-z-]+$/)
        expect(error.path).not.toContain('/')
      }
    }
  })
})
