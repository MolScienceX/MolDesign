import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { closeApps, isBrowser, launchApp } from './helpers'

test.afterEach(closeApps)

test('英文 Web 打开已有未命名文件后另存为保留完整原名', async () => {
  test.skip(!isBrowser(), '仅验证 Web 保存窗口')
  const { page } = await launchApp()
  const downloads: import('@playwright/test').Download[] = []
  page.on('download', (download) => downloads.push(download))

  const chooseLanguage = async () => {
    await page.locator('.menu-hamburger').click()
    await page.getByTestId('menu-group-language').click()
    await page.getByTestId('menu-language-en').click()
    await page.locator('.menu-hamburger').click()
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
    await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  }
  await chooseLanguage()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')

  const openSaveAs = async () => {
    await page.locator('.menu-hamburger').click()
    await page.locator('.menu-primary').getByRole('button', { name: 'File', exact: false }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: 'Save as', exact: false }).click()
    const dialog = page.getByRole('dialog', { name: 'Save file' })
    await expect(dialog).toBeVisible()
    return dialog
  }

  // 先生成一个有效 .mold 样本，再以指定文件名打开。
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const before = downloads.length
  await page.locator('.menu-hamburger').click()
  await page.locator('.menu-primary').getByRole('button', { name: 'File', exact: false }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: 'Save', exact: false }).first().click()
  const saveDialog = page.getByRole('dialog', { name: 'Save file' })
  await expect(saveDialog).toBeVisible()
  await saveDialog.getByRole('button', { name: 'Download', exact: true }).click()
  await expect.poll(() => downloads.length).toBe(before + 1)
  const basePath = test.info().outputPath('base.mold')
  await downloads.at(-1)!.saveAs(basePath)
  const baseBytes = await readFile(basePath)

  for (const name of ['未命名.mold', '未命名.谱图.mold']) {
    const openChooser = page.waitForEvent('filechooser')
    await page.locator('.menu-hamburger').click()
    await page.locator('.menu-primary').getByRole('button', { name: 'File', exact: false }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: /^Open(?:\s+(?:Ctrl|⌘)|$)/ }).click()
    const chooser = await openChooser
    await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: baseBytes })
    await expect(page).toHaveTitle(`${name} - 分子设计（MolDesign）`)

    const beforeCancel = downloads.length
    const cancelDialog = await openSaveAs()
    await expect(cancelDialog.locator('input[name="filename"]')).toHaveValue(name)
    await cancelDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.waitForTimeout(400)
    expect(downloads.length).toBe(beforeCancel)

    const downloadDialog = await openSaveAs()
    await expect(downloadDialog.locator('input[name="filename"]')).toHaveValue(name)
    await downloadDialog.getByRole('button', { name: 'Download', exact: true }).click()
    await expect.poll(() => downloads.length).toBe(beforeCancel + 1)
    expect(downloads.at(-1)!.suggestedFilename()).toBe(name)
    await expect(page.getByRole('alert')).toContainText('Started downloading')
    await expect(page).toHaveTitle(`${name} - 分子设计（MolDesign）`)
  }
})
