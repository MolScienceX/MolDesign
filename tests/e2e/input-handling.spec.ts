import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

test('一次 Ctrl+C 只触发一次 Office 复制', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const before = await page.evaluate(() => window.desktopApi.officeCopyCount!())
  await page.keyboard.press('Control+c')
  await expect.poll(() => page.evaluate(() => window.desktopApi.officeCopyCount!())).toBe(before + 1)
  // 复制链路可能异步回退到静态图，等待终态后再确认没有第二条通道重复触发。
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.desktopApi.officeCopyCount!())).toBe(before + 1)
})
