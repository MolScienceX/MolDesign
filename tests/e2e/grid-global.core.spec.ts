import { expect, test } from '@playwright/test'
import { closeApps, isBrowser, launchApp } from './helpers'

test.afterEach(closeApps)

test('标签间共享全局网格开关', async () => {
  const { page } = await launchApp()
  const gridToggle = page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle')
  const grid = page.getByTestId('mold-grid')

  await gridToggle.click()
  await expect(grid).toBeVisible()

  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  await expect(grid).toBeVisible()

  await gridToggle.click()
  await expect(grid).toHaveCount(0)

  await page.locator('.document-tab').first().locator('.document-tab-name').click()
  await expect(page.locator('.document-tab').first()).toHaveClass(/active/)
  await expect(grid).toHaveCount(0)

  const deadline = Date.now() + 1000
  while (Date.now() < deadline) {
    await expect(grid).toHaveCount(0)
    await page.waitForTimeout(100)
  }
})

test('打开并关闭设置对话框不影响网格显示', async () => {
  const { page } = await launchApp()
  const gridToggle = page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle')
  const grid = page.getByTestId('mold-grid')

  await gridToggle.click()
  await expect(grid).toBeVisible()

  await page.getByTestId('mold-app-settings').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('dialog').getByTestId('close-window-button').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await expect(grid).toBeVisible()
})

test('Electron 重启后保持网格显示', async () => {
  test.skip(isBrowser(), 'Web 版不使用 Electron userData 目录重启')
  const first = await launchApp()
  await first.page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  await expect(first.page.getByTestId('mold-grid')).toBeVisible()
  await closeApps()

  const second = await launchApp()
  await expect(second.page.getByTestId('mold-grid')).toBeVisible()
})
