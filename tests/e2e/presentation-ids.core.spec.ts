import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp, mockSaveDialog, waitForTabEditor } from './helpers'
import { canvasAtomFill, svgAtomFill } from './helpers/presentation'

test.afterEach(closeApps)

const blue = 'rgb(26, 115, 232)'

function atoms(page: Page) {
  return page.evaluate(() => [...window.ketcher!.editor.struct().atoms.entries()].map(([id, atom]) => ({ id, label: atom.label })))
}

async function deleteFirstMoleculeAtomAndColorNitrogen(page: Page) {
  await page.evaluate(() => window.ketcher!.setMolecule('CC.N'))
  await expectStructure(page, 3, 1)
  expect(await atoms(page)).toEqual([{ id: 0, label: 'C' }, { id: 1, label: 'C' }, { id: 2, label: 'N' }])
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [1] }))
  await page.locator('.left-tool-panel').getByTestId('mold-erase').click()
  await expectStructure(page, 2, 0)
  expect(await atoms(page)).toEqual([{ id: 0, label: 'C' }, { id: 2, label: 'N' }])
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [2] }))
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => canvasAtomFill(page, 'N')).toContain(blue)
}

async function fileCommand(page: Page, name: RegExp) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name }).click()
}

async function downloadFile(page: Page, filename: string, output: string, command: () => Promise<void>) {
  const downloadEvent = page.waitForEvent('download')
  await command()
  const dialog = page.getByRole('dialog', { name: '保存文件' })
  await dialog.locator('input[name="filename"]').fill(filename)
  await dialog.getByRole('button', { name: '下载', exact: true }).click()
  await (await downloadEvent).saveAs(output)
}

test('A 删除原子后保存重开，另一分子的颜色仍在', async () => {
  const { app, page } = await launchApp()
  await deleteFirstMoleculeAtomAndColorNitrogen(page)
  const fileName = 'deleted-atom.mold'
  const filePath = test.info().outputPath(fileName)
  const save = () => fileCommand(page, /^保存(?:\s|$)/)
  if (app) {
    await mockSaveDialog(app, filePath, 'mold')
    await save()
    await expect.poll(() => readFile(filePath).then(() => true, () => false)).toBe(true)
  } else {
    await downloadFile(page, fileName, filePath, save)
  }
  await expect(page).toHaveTitle(`${fileName} - 分子设计（MolDesign）`)
  await page.locator('.document-tab.active .document-tab-close').click()
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))

  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, filePath)
    await fileCommand(page, /^打开/)
  } else {
    const choosing = page.waitForEvent('filechooser')
    await fileCommand(page, /^打开/)
    await (await choosing).setFiles(filePath)
  }
  await expect(page).toHaveTitle(`${fileName} - 分子设计（MolDesign）`)
  await expectStructure(page, 2, 0)
  const observed = { atoms: await atoms(page), nitrogen: await canvasAtomFill(page, 'N'), carbon: await canvasAtomFill(page, 'C') }
  console.log('S01.8 A', JSON.stringify(observed))
  await test.info().attach('reopened-presentation', { body: JSON.stringify(observed), contentType: 'application/json' })
  await expect.poll(() => canvasAtomFill(page, 'N')).toContain(blue)
  expect(await canvasAtomFill(page, 'C')).not.toBe(blue)
})

test('B 删除原子后导出 SVG，颜色在正确原子上', async () => {
  const { app, page } = await launchApp()
  await deleteFirstMoleculeAtomAndColorNitrogen(page)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const fileName = 'deleted-atom.svg'
  const filePath = test.info().outputPath(fileName)
  const exportSvg = async () => {
    await fileCommand(page, /^导出 ▸$/)
    await page.locator('.full-menu-popup').getByRole('button', { name: '导出图片 SVG', exact: true }).click()
  }
  if (app) {
    await mockSaveDialog(app, filePath, 'svg')
    await exportSvg()
    await expect.poll(() => readFile(filePath, 'utf8').catch(() => '')).toContain('<svg')
  } else {
    await downloadFile(page, fileName, filePath, exportSvg)
  }
  const nitrogen = await svgAtomFill(page, await readFile(filePath, 'utf8'), 'N')
  console.log('S01.8 B', JSON.stringify({ nitrogen }))
  await test.info().attach('exported-presentation', { body: JSON.stringify({ nitrogen }), contentType: 'application/json' })
  expect(nitrogen).toContain(blue)
})
