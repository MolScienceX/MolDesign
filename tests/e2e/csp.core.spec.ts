import { nmrContent } from './helpers'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, openNmr } from './helpers'

test.afterEach(closeApps)

/**
 * S03-02：生产 CSP 移除 unsafe-eval 后，主流程（绘制、模板、NMR Worker、导出）
 * 不得出现 CSP 违规。浏览器/Electron 都通过 securitypolicyviolation 事件取证。
 */
async function startViolationWatch(page: Page) {
  const consoleViolations: string[] = []
  page.on('console', (message) => {
    const text = message.text()
    if (/Content Security Policy|unsafe-eval|securitypolicyviolation/i.test(text)) consoleViolations.push(text)
  })
  await page.evaluate(() => {
    const target = window as unknown as { __cspViolations?: string[] }
    target.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      target.__cspViolations!.push(`${event.violatedDirective} ${event.blockedURI}`)
    })
  })
  return consoleViolations
}

const violationsOf = (page: Page) => page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [])

test('生产 CSP 下绘制、NMR Worker 与导出均无违规', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  const consoleViolations = await startViolationWatch(page)

  // 1) 绘制（Ketcher/Indigo）
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)

  // 2) 模板库预览（SVG 渲染）
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toBeVisible()
  await page.getByTestId('template-group-Rings').click()
  await expect(page.locator('.template-card img')).not.toHaveCount(0)

  // 3) NMR Worker 首次预测（谱库加载 + Worker 计算）
  const nmrPage = await openNmr(page, '1H')
  await expect(nmrPage.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(nmrPage).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  const resultConsoleViolations = await startViolationWatch(nmrPage)

  // 4) 导出 SVG（桌面落盘；Web 使用下载对话框）
  if (app) {
    const svgPath = path.resolve('test-results', 'csp-export.svg')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, svgPath)
  }
  await nmrPage.getByTestId('nmr-export-toggle').click()
  await nmrPage.getByTestId('nmr-export-svg').click()
  if (app) {
    await expect(nmrPage.getByTestId('nmr-export-message')).toContainText('已导出 SVG')
  }

  expect(await violationsOf(page)).toEqual([])
  expect(consoleViolations).toEqual([])
  expect(await violationsOf(nmrPage)).toEqual([])
  expect(resultConsoleViolations).toEqual([])
})
