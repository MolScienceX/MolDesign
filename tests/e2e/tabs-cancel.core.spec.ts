import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, waitForTabEditor } from './helpers'

test.afterEach(closeApps)

const waitForEditor = (page: Page) => page.waitForFunction(() => {
  const active = document.querySelector('.editor-tab-content.active')
  return active?.contains(window.ketcher!.editor.render.clientArea) === true
})

// 依次准备标签；molecules 与 tab 一一对应，null 表示留空白（干净）
async function prepareTabs(page: Page, molecules: Array<string | null>) {
  await waitForEditor(page)
  for (let index = 0; index < molecules.length; index += 1) {
    if (index > 0) {
      await page.getByTestId('new-document-tab').click()
      await waitForTabEditor(page, page.locator('.document-tab').nth(index))
    }
    const molecule = molecules[index]
    if (molecule !== null) {
      await page.evaluate((value) => window.ketcher!.setMolecule(value), molecule)
      await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
    }
  }
}

const openTabMenu = async (page: Page, index: number) => {
  await page.locator('.document-tab').nth(index).locator('.document-tab-name').click({ button: 'right' })
  await expect(page.getByTestId('tab-context-menu')).toBeVisible()
}

const activeTabName = (page: Page) => page.locator('.document-tab.active .document-tab-name').innerText()

test('关闭其他中途取消：目标保持 active，已关闭不恢复、其余停止', async () => {
  const { page } = await launchApp()
  await prepareTabs(page, [null, null, 'CC'])
  // A=0（空/干净，目标）、B=1（空/干净）、C=2（CC，脏）
  await page.locator('.document-tab').nth(0).locator('.document-tab-name').click()
  await waitForEditor(page)

  await openTabMenu(page, 0)
  await page.getByTestId('tab-context-menu').getByRole('button', { name: '关闭其他' }).click()

  // B 干净直接关，C 脏弹确认 → 取消
  await expect(page.getByTestId('unsaved-cancel')).toBeVisible()
  await page.getByTestId('unsaved-cancel').click()
  await expect(page.getByTestId('unsaved-cancel')).toHaveCount(0)

  // A 必须为 active；B 已关闭不回滚；C 保留（脏）
  await expect(page.locator('.document-tab')).toHaveCount(2)
  expect((await activeTabName(page)).includes('未命名')).toBe(true)
  await page.locator('.document-tab').nth(1).locator('.document-tab-name').click()
  await waitForEditor(page)
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
  // 没有 busy 残留
  await expect(page.getByTestId('document-state')).not.toHaveText('正在处理文档')
})

test('首个脏标签就取消：全部保留且目标 active', async () => {
  const { page } = await launchApp()
  await prepareTabs(page, [null, 'CC', null])
  await page.locator('.document-tab').nth(0).locator('.document-tab-name').click()
  await waitForEditor(page)

  await openTabMenu(page, 0)
  await page.getByTestId('tab-context-menu').getByRole('button', { name: '关闭其他' }).click()
  // B 是首个脏标签 → 立即确认
  await expect(page.getByTestId('unsaved-cancel')).toBeVisible()
  await page.getByTestId('unsaved-cancel').click()

  await expect(page.locator('.document-tab')).toHaveCount(3)
  expect((await activeTabName(page)).includes('未命名')).toBe(true)
  await expect(page.getByTestId('unsaved-cancel')).toHaveCount(0)
})

test('操作结束后无 busy 残留，脏文档只弹一次确认', async () => {
  const { page } = await launchApp()
  await prepareTabs(page, [null, null, 'CC'])
  await page.locator('.document-tab').nth(0).locator('.document-tab-name').click()
  await waitForEditor(page)

  await openTabMenu(page, 0)
  await page.getByTestId('tab-context-menu').getByRole('button', { name: '关闭其他' }).click()
  await expect(page.getByTestId('unsaved-cancel')).toBeVisible()
  // 只出现一次确认（C 是唯一的脏文档）
  await expect(page.locator('.unsaved-dialog')).toHaveCount(1)
  await page.getByTestId('unsaved-cancel').click()
  await expect(page.getByTestId('unsaved-cancel')).toHaveCount(0)
  await page.waitForTimeout(300)
  await expect(page.getByTestId('unsaved-cancel')).toHaveCount(0)
})
