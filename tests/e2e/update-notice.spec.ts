import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const readyStatus = {
  currentVersion: '1.10.2',
  phase: 'ready',
  version: '1.10.3',
  preferences: { autoCheck: true, backgroundDownload: true },
}

test('更新未就绪无占位，就绪按钮固定在左栏底部，矮窗滚动后仍可操作', async () => {
  const { app, page } = await launchApp()
  expect(app).toBeTruthy()
  const left = page.locator('.left-tool-panel')
  const row = page.getByTestId('software-update-row')
  const button = page.getByTestId('software-update')

  // 未就绪：不显示按钮，也不为它留下空行或分隔线。
  await expect(row).toHaveCount(0)
  await expect(button).toHaveCount(0)
  const idle = await left.evaluate((panel) => {
    const scroll = panel.querySelector('.left-tool-scroll')!.getBoundingClientRect()
    const bounds = panel.getBoundingClientRect()
    return { scrollBottom: scroll.bottom, panelBottom: bounds.bottom }
  })
  expect(Math.abs(idle.scrollBottom - idle.panelBottom)).toBeLessThan(1.5)

  // 就绪：主进程推送同一状态通道，按钮出现在左栏固定底部。
  await app!.evaluate(({ BrowserWindow }, status) => {
    BrowserWindow.getAllWindows()[0].webContents.send('updates:status', status)
  }, readyStatus)
  await expect(row).toBeVisible()
  await expect(button).toHaveText('更新')
  await expect(button).toHaveAttribute('title', '更新已准备好，点击安装并重启')
  await expect(button).toBeEnabled()
  const pinned = await left.evaluate((panel) => {
    const scroll = panel.querySelector('.left-tool-scroll')!.getBoundingClientRect()
    const updateRow = panel.querySelector('[data-testid="software-update-row"]')!.getBoundingClientRect()
    const bounds = panel.getBoundingClientRect()
    return { rowTop: updateRow.top, rowBottom: updateRow.bottom, scrollBottom: scroll.bottom, panelBottom: bounds.bottom }
  })
  expect(pinned.rowTop).toBeGreaterThanOrEqual(pinned.scrollBottom - 0.5)
  expect(Math.abs(pinned.rowBottom - pinned.panelBottom)).toBeLessThan(1.5)

  // 矮窗（桌面最小 1024×700）：绘图工具独立滚动，滚到末项后按钮仍完整可见且命中。
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 700))
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThanOrEqual(700)
  await page.locator('.left-tool-scroll').evaluate((scroll) => { scroll.scrollTop = scroll.scrollHeight })
  const lastTool = page.locator('.left-tool-panel .tool-grid button').last()
  await expect(lastTool).toBeVisible()
  await expect(button).toBeVisible()
  expect(await button.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)
    return hit === node || node.contains(hit)
  })).toBe(true)
  await button.focus()
  await expect(button).toBeFocused()
  await page.screenshot({ path: test.info().outputPath('update-ready-short-window.png') })
})
