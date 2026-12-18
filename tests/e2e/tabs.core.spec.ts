import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const openTabs = async (page: Page, count: number) => {
  for (let index = 0; index < count; index += 1) {
    await page.getByTestId('new-document-tab').click()
    await page.waitForTimeout(200)
  }
}

const openTabMenu = async (page: Page, index: number) => {
  await page.locator('.document-tab').nth(index).locator('.document-tab-name').click({ button: 'right' })
  await expect(page.getByTestId('tab-context-menu')).toBeVisible()
}

test('标签右键关闭其他只保留目标', async () => {
  const { page } = await launchApp()
  await openTabs(page, 2)
  await expect(page.locator('.document-tab')).toHaveCount(3)
  await openTabMenu(page, 1)
  await page.getByTestId('tab-context-menu').getByRole('button', { name: '关闭其他' }).click()
  await expect(page.locator('.document-tab')).toHaveCount(1)
  await expect(page.locator('.document-tab').first()).toHaveClass(/active/)
})

test('标签右键关闭全部回到一个空白标签', async () => {
  const { page } = await launchApp()
  await openTabs(page, 2)
  await openTabMenu(page, 0)
  await page.getByTestId('tab-context-menu').getByRole('button', { name: '关闭全部' }).click()
  await expect(page.locator('.document-tab')).toHaveCount(1)
  await expect(page.locator('.document-tab-name').first()).toContainText('未命名')
})

test('非活动标签的关闭按钮能单独关掉自己', async () => {
  const { page } = await launchApp()
  await openTabs(page, 2)
  await expect(page.locator('.document-tab')).toHaveCount(3)
  await page.locator('.document-tab').first().locator('.document-tab-close').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
})

test('未保存标签的复制路径禁用', async () => {
  const { page } = await launchApp()
  await openTabMenu(page, 0)
  await expect(page.getByTestId('tab-context-menu').getByRole('button', { name: '复制文件路径' })).toBeDisabled()
})
