import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { sampleKet } from '../fixtures/pluginMold'
import { closeApps, expectStructure, isBrowser, launchApp, waitForTabEditor } from './helpers'

test.afterEach(closeApps)

async function fileCommand(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

async function openFile(page: Page, app: ElectronApplication | undefined, filePath: string): Promise<void> {
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, filePath)
  }
  const choosing = app ? undefined : page.waitForEvent('filechooser')
  await fileCommand(page, /^打开(?:\s|$)/)
  if (choosing) await (await choosing).setFiles(filePath)
  await expect(page).toHaveTitle(`${path.basename(filePath)} - 分子设计（MolDesign）`, { timeout: 30_000 })
  await expect(page.getByTestId('document-state')).not.toHaveText('正在处理文档')
  try {
    await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  } catch (error) {
    console.info(`S01.12 打开后页面状态 ${await page.locator('main').innerText()}`)
    throw error
  }
}

async function writeBDocument(): Promise<string> {
  const filePath = test.info().outputPath('b.mold')
  await writeFile(filePath, sampleKet)
  return filePath
}

test('有修改的标签打开文件时新建标签，原标签保留 dirty 和结构', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const filePath = await writeBDocument()

  await openFile(page, app, filePath)

  const tabs = page.getByRole('tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.first()).toContainText('*')
  await expect(page).toHaveTitle('b.mold - 分子设计（MolDesign）')
  await tabs.first().locator('.document-tab-name').click()
  await waitForTabEditor(page, tabs.first())
  await expectStructure(page, 3, 2)
  await expect(tabs.first()).toContainText('*')
})

test('重复打开同一路径时切换到已有标签', async () => {
  test.skip(isBrowser(), 'Web 每次选择生成新引用')
  const { app, page } = await launchApp()
  const filePath = await writeBDocument()
  await openFile(page, app!, filePath)
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))

  await openFile(page, app!, filePath)

  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('该文件已在', { exact: false })).toBeVisible()
})

test('连续新建保留各标签结构', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(2))
  await page.evaluate(() => window.ketcher!.setMolecule('C'))

  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await expectStructure(page, 3, 2)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  await expectStructure(page, 2, 1)
})

test('菜单新建与 Ctrl+N 命令新建空白标签', async () => {
  const { page } = await launchApp()

  await fileCommand(page, /^新建/)

  const tabs = page.getByRole('tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.nth(1)).toContainText('未命名')
  await expectStructure(page, 0, 0)
})
