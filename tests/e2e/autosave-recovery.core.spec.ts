import { expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp } from './helpers'

test.afterEach(closeApps)

function draftCount(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('tab-drafts')
      const count = transaction.objectStore('tab-drafts').count()
      transaction.oncomplete = () => { db.close(); resolve(count.result) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))
}

test('稍后处理和 Esc 保留草稿，再次重载可以全部放弃', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const recovery = page.getByRole('dialog', { name: '恢复未保存的文档' })

  await page.reload()
  await expect(recovery).toBeVisible()
  await expect(recovery.getByTestId('recovery-draft')).toHaveCount(1)
  await recovery.getByTestId('recovery-later').click()
  await expect(recovery).toBeHidden()
  expect(await draftCount(page)).toBe(1)

  await page.reload()
  await expect(recovery).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(recovery).toBeHidden()
  expect(await draftCount(page)).toBe(1)

  await page.reload()
  await expect(recovery).toBeVisible()
  await recovery.getByTestId('recovery-discard-all').click()
  await expect(recovery).toBeHidden()
  await expect.poll(() => draftCount(page)).toBe(0)
})
