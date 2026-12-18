import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 生产 CSP 守门员（S03-01）：
 * - 生产 HTML 模板不得含独立的 `unsafe-eval`（允许 `wasm-unsafe-eval`，二者不可混淆）；
 * - 若已构建出最终 HTML（dist/renderer、dist-web），同样断言，防止构建期插件重新注入。
 *
 * 开发服务器可以按需在开发配置注入 eval 便利，但不得写回生产模板。
 */
const TEMPLATES = [
  'shells/electron/renderer/index.html',
  'shells/web/index.html',
]

const BUILT = [
  'dist/renderer/index.html',
  'dist-web/index.html',
]

function cspOf(html: string): string {
  const match = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i.exec(html)
  return match?.[1] ?? ''
}

function scriptSrc(csp: string): string {
  const match = /(?:^|;)\s*script-src\s+([^;]*)/i.exec(csp)
  return match?.[1]?.trim() ?? ''
}

function tokens(policy: string): string[] {
  return policy.split(/\s+/).filter(Boolean)
}

describe('生产 CSP 不含 unsafe-eval', () => {
  for (const file of TEMPLATES) {
    it(`${file} 的 script-src 不含独立 unsafe-eval`, () => {
      const csp = cspOf(readFileSync(path.resolve(file), 'utf8'))
      expect(csp).not.toBe('')
      expect(csp).toMatch(/connect-src 'self'\s*;/)
      const tokensList = tokens(scriptSrc(csp))
      expect(tokensList).not.toContain("'unsafe-eval'")
      // wasm-unsafe-eval 是允许的；但必须显式保留（Indigo WASM 需要）。
      expect(tokensList).toContain("'wasm-unsafe-eval'")
    })
  }

  for (const file of BUILT) {
    const built = path.resolve(file)
    if (!existsSync(built)) continue
    it(`${file}（最终产物）的 script-src 不含独立 unsafe-eval`, () => {
      const csp = cspOf(readFileSync(built, 'utf8'))
      expect(csp).not.toBe('')
      expect(csp).toMatch(/connect-src 'self'\s*;/)
      expect(tokens(scriptSrc(csp))).not.toContain("'unsafe-eval'")
    })
  }
})
