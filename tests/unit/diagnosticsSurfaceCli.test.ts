import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/**
 * B7-09B-R2 收尾：实际 CLI 模式回归。
 * 只接受 MODES 自身声明的键；原型链属性（constructor / __proto__ / toString）必须退出 2。
 * 四种正常扫描在完整产物存在时用真实 CLI 跑通；产物未构建时只跳过正向用例。
 */
const script = path.resolve('scripts/check-diagnostics-surface.mjs')

/** 实际跑 CLI，返回退出码。 */
function run(mode: string): number | undefined {
  try {
    execFileSync(process.execPath, [script, mode], { cwd: process.cwd(), stdio: 'pipe' })
    return 0
  } catch (error) {
    const status = (error as { status?: unknown }).status
    return typeof status === 'number' ? status : undefined
  }
}

function built(): boolean {
  const required = [
    'dist/main/index.js',
    'dist/preload/index.js',
    'dist/renderer/index.html',
    'dist-web/index.html',
    'dist-test/main/index.js',
    'dist-test/preload/index.js',
  ]
  if (!required.every((file) => existsSync(file))) return false
  const renderer = 'dist-test/renderer'
  return existsSync(renderer)
    && readdirSync(renderer, { recursive: true, encoding: 'utf8' }).some((name) => /\.(?:c?js|mjs)$/.test(name))
}

describe('诊断面扫描 CLI 模式（B7-09B-R2 收尾）', () => {
  it('只接受 MODES 自身声明的键：constructor / __proto__ / toString 退出 2', () => {
    for (const mode of ['constructor', '__proto__', 'toString']) {
      expect(run(mode), mode).toBe(2)
    }
  })

  it.skipIf(!built())('四种正常扫描用实际 CLI 通过', () => {
    for (const mode of ['production', 'production:web', 'production:both', 'diagnostics']) {
      expect(run(mode), mode).toBe(0)
    }
  })
})
