import { expect, test } from '@playwright/test'
import { closeApps, expectStructure, launchApp, waitForTabEditor } from './helpers'

test.afterEach(closeApps)

test('关闭新建标签后原标签的结构服务仍绑定当前编辑器', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.locator('.document-tab.active .document-tab-close').click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  await expectStructure(page, 3, 2)

  expect(await page.evaluate(() => window.ketcher!.getSmiles())).toBe('CCO')
})
