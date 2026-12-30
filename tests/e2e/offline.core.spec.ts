import { nmrContent } from './helpers'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { closeApps, launchApp, nativeNmrWindowSnapshots, openNmr, saveThroughToolbar, expectTitleAfterSave } from './helpers'

/**
 * 「当前版本零联网」的行为级证据（S8）。
 *
 * 断言：绘制苯环 → ¹H NMR 预测（走本地谱库 + Worker）→ 保存 .mold 全链路中，
 * 除 127.0.0.1/localhost（浏览器形态的本地开发服务器）外没有任何 http(s) 请求。
 *
 * 未来云端落地时，把本测试的断言从"零外网"改为"仅白名单域名"——它就是云端开启时的对照基线。
 */
test.afterEach(closeApps)

const LOCAL_HOST = /^(https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?)/

function isExternal(url: string): boolean {
  return /^https?:\/\//.test(url) && !LOCAL_HOST.test(url)
}

test('当前版本全链路零外网请求（云端开启前的对照基线）', async () => {
  test.setTimeout(180_000)
  const external: string[] = []
  const { app, page } = await launchApp({
    onPageCreated: (created) => {
      created.on('request', (request) => {
        if (isExternal(request.url())) external.push(request.url())
      })
    },
  })

  // 1) 绘制：苯环模板
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 350, y: 250 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)

  // 2) 本地 NMR 预测（首次会载入 6.2 MB 本地谱库并通过 Worker 计算）
  const nmrPage = await openNmr(page, '1H')
  await expect(nmrPage.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(nmrPage).locator('.nmr-shift-label')).toHaveCount(1)
  expect(await nmrContent(nmrPage).locator('.nmr-shift-label').evaluate((node) => node.childNodes[0]?.textContent)).toBe('7.36')
  await nmrPage.keyboard.press('Escape').catch(() => undefined)
  if (nmrPage !== page) await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(0)
  else await expect(page.getByTestId('nmr-modal')).toHaveCount(0)

  // 3) 保存 .mold（各形态沿用既有保存流程，不改变既有 12 项用例行为）
  const directory = path.resolve('test-results', 'offline-core')
  await mkdir(directory, { recursive: true })
  const nativePath = path.join(directory, 'offline.mold')
  const downloadEvent = app ? undefined : page.waitForEvent('download')
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
    }, nativePath)
  }
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[name="filename"]').fill('offline.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await downloadEvent
  }
  await expectTitleAfterSave(page, 'offline.mold')

  // 4) 事件监听 + 资源时间线双重取证（后者覆盖页面加载早期、监听器挂载前发出的请求）
  const resourceExternal = await page.evaluate(() =>
    performance.getEntriesByType('resource')
      .map((entry) => (entry as PerformanceResourceTiming).name)
      .filter((name) => /^https?:\/\//.test(name) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(name)))
  expect([...external, ...resourceExternal]).toEqual([])

  // 5) CSP 静态断言：connect-src 'self' 是"当前零联网"的硬保证
  const csp = await page.evaluate(() =>
    document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '')
  expect(csp).toContain("connect-src 'self'")
})
