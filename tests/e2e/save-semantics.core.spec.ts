import { readFile, stat, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, mockSaveDialog, saveThroughToolbar } from './helpers'

test.afterEach(closeApps)

async function fileMenu(page: Page, command: RegExp) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: command }).click()
}

test('另存为 MOL 写出副本后，原文档标题与未保存标记不变', async () => {
  const { app, page } = await launchApp()
  const nativePath = test.info().outputPath('a.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  if (app) await mockSaveDialog(app, nativePath, 'mold')
  const nativeDownload = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (nativeDownload) {
    await page.getByRole('dialog', { name: '保存文件' }).locator('input[name="filename"]').fill('a.mold')
    await page.getByRole('dialog', { name: '保存文件' }).getByRole('button', { name: '下载', exact: true }).click()
    expect((await nativeDownload).suggestedFilename()).toBe('a.mold')
  }
  await expect(page).toHaveTitle('a.mold - 分子设计（MolDesign）')

  await page.getByTestId('mold-atom-C').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 350, y: 350 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(4)
  const originalTitle = '*a.mold - 分子设计（MolDesign）'
  await expect(page).toHaveTitle(originalTitle)

  const copyPath = test.info().outputPath('copy.mol')
  if (app) await mockSaveDialog(app, copyPath, 'mol')
  await fileMenu(page, /^另存为/)
  if (app) {
    await expect.poll(() => readFile(copyPath, 'utf8').catch(() => '')).toContain('V3000')
  } else {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    const formats = dialog.locator('select')
    const first = formats.locator('option').first()
    await expect(first).toHaveText(/^分子设计文档/)
    await expect(formats.locator('option:checked')).toHaveText(/^分子设计文档/)
    await expect(dialog.locator('input[name="filename"]')).toHaveValue('a.mold')
    const molFormat = formats.locator('option').filter({ hasText: /^MOL V3000/ })
    await formats.selectOption((await molFormat.getAttribute('value'))!)
    await dialog.locator('input[name="filename"]').fill('copy.mol')
    const downloadEvent = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    const download = await downloadEvent
    expect(download.suggestedFilename()).toBe('copy.mol')
    expect(await readFile((await download.path())!, 'utf8')).toContain('V3000')
  }
  await expect(page.getByRole('alert')).toContainText('当前窗口仍是原文档')
  await expect(page).toHaveTitle(originalTitle)
})

test('有损写回 MOL 提供三选一，取消时不写入', async () => {
  const { app, page } = await launchApp()
  const path = test.info().outputPath('source.mol')
  const mol = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    return window.ketcher!.getMolfile('v2000')
  })
  await writeFile(path, mol, 'utf8')
  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, path)
    await fileMenu(page, /^打开/)
  } else {
    const chooser = page.waitForEvent('filechooser')
    await fileMenu(page, /^打开/)
    await (await chooser).setFiles(path)
  }
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
  await expect(page).toHaveTitle('source.mol - 分子设计（MolDesign）')

  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  await page.mouse.move(bounds.x + 300, bounds.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 380, bounds.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toBeVisible()
  const dirtyTitle = '*source.mol - 分子设计（MolDesign）'
  await expect(page).toHaveTitle(dirtyTitle)
  const before = await stat(path)
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))

  if (app) await saveThroughToolbar(page)
  else await page.keyboard.press('Control+s')
  const choice = page.getByTestId('confirm-dialog')
  await expect(choice).toBeVisible()
  await expect(choice).toContainText('括号')
  await expect(choice.getByRole('button')).toHaveCount(3)
  await expect(choice.getByTestId('confirm-choice-mold')).toHaveText('另存为分子设计文档（推荐）')
  await expect(choice.getByTestId('confirm-choice-write')).toHaveText(/^仍写回 MOL V2000/)
  await choice.getByTestId('confirm-choice-cancel').click()

  await expect(choice).toHaveCount(0)
  await expect(page).toHaveTitle(dirtyTitle)
  expect((await stat(path)).mtimeMs).toBe(before.mtimeMs)
  expect(await readFile(path, 'utf8')).toBe(mol)
  expect(downloads).toEqual([])
})
