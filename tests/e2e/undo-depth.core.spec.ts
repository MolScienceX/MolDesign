import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp, saveThroughToolbar, continueFromSavedCopy, isBrowser } from './helpers'

test.afterEach(closeApps)

async function drawAtoms(page: Page, start: number, count: number): Promise<void> {
  await page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { tool(name: string, opts?: unknown): unknown }
    editor.tool('atom', { label: 'C' })
  })
  const box = await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox()
  if (!box || box.width < 500 || box.height < 320) throw new Error('需要能够容纳 8 × 5 点击点的画布')
  for (let offset = 0; offset < count; offset += 1) {
    const index = start + offset
    await page.mouse.click(box.x + 40 + (index % 8) * 60, box.y + 40 + Math.floor(index / 8) * 60)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(index + 1)
  }
}

async function undo(page: Page, count: number, afterClick?: (index: number) => Promise<void>): Promise<void> {
  await page.keyboard.press('Escape')
  const button = page.locator('.command-zones').getByRole('button', { name: /^撤销/ })
  for (let index = 0; index < count; index += 1) {
    await button.click()
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.historyPtr))
      .toBe(Math.max(0, 31 - index))
    await afterClick?.(index)
  }
}

test('40 步后撤销到底时停止并提示上限', async () => {
  const { page } = await launchApp()
  await drawAtoms(page, 0, 40)
  await undo(page, 40, async (index) => {
    if (index === 32) {
      console.info(`S01.9 第 33 次撤销提示 ${JSON.stringify(await page.getByTestId('toast').textContent())}`)
      await expect(page.getByText('已到撤销上限', { exact: false }).first()).toBeVisible()
    }
    if (index >= 32) {
      await expect(page.getByText('Undo stack is empty', { exact: false })).toHaveCount(0)
      await expect(page.locator('.error-toast.toast-error')).toHaveCount(0)
    }
  })
  await expectStructure(page, 8, 0)
  console.info(`S01.9 40 步撤销结果 ${JSON.stringify(await page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    historyPtr: window.ketcher!.editor.historyPtr,
  })))}`)
  await page.screenshot({ path: test.info().outputPath('undo-limit.png') })
})

test('复合排布到撤销上限保留图稿、星号和重做', async () => {
  // 这一条要保存之前的撤销历史一直留到上限。Web 下载不产生保存点（F-090），从副本重开又会清空历史，只在桌面验证。
  test.skip(isBrowser(), 'Web 下载不产生保存点，保存前的撤销历史无法延续到上限')
  const { app, page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = (await canvas.boundingBox())!
  for (const [index, symbol] of ['N', 'Cl'].entries()) {
    await page.getByTestId(`mold-atom-${symbol}`).click()
    await canvas.click({ position: { x: 500 + index * 200, y: 220 + index * 140 } })
  }
  const saved = test.info().outputPath('zero.mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, saved)
  }
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('zero.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading!).saveAs(saved)
  }
  await expect(page).toHaveTitle('zero.mold - 分子设计（MolDesign）')
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  const originalBytes = await readFile(saved)

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.mouse.move(bounds.x + 450, bounds.y + 140)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 800, bounds.y + 440, { steps: 8 })
  await page.mouse.up()
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 100, y: 100 } })
  await drawAtoms(page, 2, 32)
  await expectStructure(page, 34, 0)

  const undoButton = page.locator('.command-zones').getByRole('button', { name: /^撤销/ })
  for (let index = 0; index < 32; index += 1) {
    await undoButton.click()
    await expectStructure(page, 33 - index, 0)
  }
  await undoButton.click()
  await expect.soft(page.getByText('已到撤销上限', { exact: false }).first()).toBeVisible()
  await expect.soft(page.getByText('Undo stack is empty', { exact: false })).toHaveCount(0)
  await expectStructure(page, 2, 0)
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
  expect(await readFile(saved)).toEqual(originalBytes)
  await page.screenshot({ path: test.info().outputPath('composite-undo-limit.png'), fullPage: true })

  await page.locator('.command-zones').getByRole('button', { name: /^重做/ }).click()
  await expectStructure(page, 3, 0)
})

test('保存点被裁剪后撤销到结构起点仍保持未保存', async () => {
  const { app, page } = await launchApp()
  await drawAtoms(page, 0, 5)
  const saved = test.info().outputPath('undo-depth-save-point.mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, saved)
  }
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('undo-depth-save-point.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading!).saveAs(saved)
  }
  await continueFromSavedCopy(page, saved)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')

  await drawAtoms(page, 5, 35)
  await undo(page, 35)
  await expectStructure(page, 8, 0)
  const observed = await page.getByTestId('document-state').textContent()
  console.info(`S01.9 保存点后 35 次撤销结果 ${JSON.stringify({ atoms: 8, documentState: observed })}`)
  await page.screenshot({ path: test.info().outputPath('save-point-after-35-undos.png') })
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
})
