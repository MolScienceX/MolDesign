import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name)
    return statSync(file).isDirectory() ? sourceFiles(file) : file.endsWith('.ts') || file.endsWith('.tsx') ? [file] : []
  })
}

// core 必须保持纯浏览器/WebView 无关的 Web 平台代码：任何 Node 专属 API 都会直接
// 破坏 Web 壳与未来 WebView/ArkWeb 壳（M10/M14）。
const FORBIDDEN: Array<[RegExp, string]> = [
  [/from\s+['"]node:/, 'node: 内置模块'],
  [/[^.\w]require\s*\(/, 'CommonJS require'],
  [/[^.\w]process\.(env|platform|versions|cwd|exit|argv)/, 'process.*'],
  [/[^.\w]__dirname\b/, '__dirname'],
]

describe('core 纯净度', () => {
  it('packages/core/src 无 Node 专属 API', () => {
    const violations = sourceFiles(path.resolve('packages/core/src')).flatMap((file) => {
      const content = readFileSync(file, 'utf8')
      return FORBIDDEN.filter(([pattern]) => pattern.test(content))
        .map(([, label]) => `${path.relative(path.resolve('packages/core/src'), file)} → ${label}`)
    })
    expect(violations).toEqual([])
  })
})
