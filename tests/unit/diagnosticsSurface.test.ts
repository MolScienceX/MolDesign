import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DIAGNOSTIC_MARKERS, findDiagnosticMarkers } from '../../scripts/check-diagnostics-surface.mjs'

function builtAssets(relative: string): string[] {
  try {
    return readdirSync(path.resolve(relative)).filter((name) => name.endsWith('.js')).map((name) => path.join(relative, name))
  } catch {
    return []
  }
}

/**
 * S04-03：扫描器自证。
 * 用“含标记”和“不含标记”的样例证明检测不是空断言；再对实际构建产物做生产/诊断扫描。
 */
function builtText(relative: string): string | null {
  try {
    return readFileSync(path.resolve(relative), 'utf8')
  } catch {
    return null
  }
}

describe('诊断面扫描器（S04-03）', () => {
  it('能识别全部诊断标记（正样例）', () => {
    const fixture = [
      "ipcRenderer.invoke('office:inspect-clipboard')",
      "ipcRenderer.invoke('office:inspect-emf')",
      "ipcRenderer.invoke('office:inspect', host, path)",
      "ipcRenderer.invoke('diagnostics:office-copy-count')",
      "ipcRenderer.invoke('diagnostics:write', message)",
      'process.env.MOLDESIGN_OLE_FORCE_FAILURE',
      'process.env.MOLDESIGN_ENABLE_DIAGNOSTICS',
      'process.env.MOLDESIGN_DIAGNOSTICS',
      'globalThis.__MOLDESIGN_DIAG_NMR_CONVERT_DELAY__ = 800',
      'globalThis.__MOLDESIGN_DIAG_FORMULA__ = probe',
      'MD_TEST_TRUST_sample',
      '测试注入：OLE 服务不可用',
    ].join('\n')
    expect(findDiagnosticMarkers(fixture)).toEqual([...DIAGNOSTIC_MARKERS])
  })

  it('单独识别选区查询入口，不把分子式计算当作诊断入口', () => {
    expect(findDiagnosticMarkers('window.__MOLDESIGN_DIAG_FORMULA__')).toEqual(['__MOLDESIGN_DIAG_FORMULA__'])
    expect(findDiagnosticMarkers('calculate({ properties: ["gross"] })')).toEqual([])
  })

  it('普通业务 bundle 不误报', () => {
    expect(findDiagnosticMarkers("ipcRenderer.invoke('office:copy', payload)\n// 常规复制与保存")).toEqual([])
  })

  it('生产 bundle（若已构建）不含诊断标记', () => {
    const main = builtText('dist/main/index.js')
    const preload = builtText('dist/preload/index.js')
    if (main === null || preload === null) return
    expect(findDiagnosticMarkers(main)).toEqual([])
    expect(findDiagnosticMarkers(preload)).toEqual([])
    for (const relative of [...builtAssets('dist/renderer/assets'), ...builtAssets('dist-web/assets')]) {
      const text = builtText(relative)
      if (text !== null) expect(findDiagnosticMarkers(text), relative).toEqual([])
    }
  })

  it('诊断 bundle（若已构建）包含诊断标记', () => {
    const main = builtText('dist-test/main/index.js')
    if (main === null) return
    expect(findDiagnosticMarkers(main).length).toBeGreaterThan(0)
  })
})
