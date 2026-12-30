import { readFile, stat } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { closeApps, expectStructure, launchApp, mockSaveDialog, saveThroughToolbar, continueFromSavedCopy } from './helpers'

test.afterEach(closeApps)

test('清空画布保留文件关联，一次撤销恢复结构、颜色和括号，一次重做再次清空', async () => {
  const { app, page } = await launchApp()

  // 1. CCO，选中 O 设为红色，画一个方括号，保存为 a.mold
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [2] }))
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#FF0000')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="2"]')).toHaveCSS('fill', 'rgb(255, 0, 0)')

  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(box.x + 300, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 380, box.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)

  const saved = test.info().outputPath('a.mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  if (app) await mockSaveDialog(app, saved, 'mold')
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('a.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading!).saveAs(saved)
  }
  await continueFromSavedCopy(page, saved)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  await expect(page).toHaveTitle('a.mold - 分子设计（MolDesign）')

  // 2. ≡ 菜单 → 编辑 → 清空画布
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '清空画布' }).click()

  // 3. 结构、括号清空
  await expectStructure(page, 0, 0)
  await expect(page.locator('.bracket-path')).toHaveCount(0)

  // 4. 文件关联保留：标题仍是 a.mold 且带未保存标记
  await expect(page).toHaveTitle('*a.mold - 分子设计（MolDesign）')
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')

  // 5. Electron：保存对话框被替换为抛错函数后点「保存」仍直接写回原文件（无另存为弹窗）
  if (app) {
    const before = await stat(saved)
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => { throw new Error('清空画布后不应弹出保存对话框') }
    })
    await saveThroughToolbar(page)
    await expect.poll(async () => (await stat(saved)).mtimeMs).toBeGreaterThan(before.mtimeMs)
    await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
    await expect(page).toHaveTitle('a.mold - 分子设计（MolDesign）')
  }

  // 6. 撤销一次：结构、O 的红色、括号全部恢复
  await page.locator('.command-zones').getByRole('button', { name: /^撤销/ }).click()
  await expectStructure(page, 3, 2)
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="2"]')).toHaveCSS('fill', 'rgb(255, 0, 0)')
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
  await expect(page.locator('.bracket-path')).toHaveCount(2)

  // 7. 重做一次：再次清空
  await page.locator('.command-zones').getByRole('button', { name: /^重做/ }).click()
  await expectStructure(page, 0, 0)
  await expect(page.locator('.bracket-path')).toHaveCount(0)
  expect((await readFile(saved)).length).toBeGreaterThan(0)
})
