import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, isBrowser, launchApp, mockSaveDialog, saveThroughToolbar } from './helpers'

test.afterEach(closeApps)

test('T06 enhanced stereo: no applicable center gives guidance, stereocenter opens group dialog', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.getByTestId('mold-enhanced-stereo').click()
  await expect(page.getByTestId('toast')).toContainText('请先绘制/选中手性中心')

  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](O)F'))
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [1] }))
  await page.getByTestId('mold-enhanced-stereo').click()
  await expect(page.getByTestId('toast')).toContainText('已选中手性中心')
  await expect(page.locator('[role="dialog"]')).toHaveCount(1)
  await page.getByTestId('stereo-and').click()
  await expect.poll(() => page.evaluate(() => {
    const atom = [...window.ketcher!.editor.struct().atoms.values()][1] as unknown as { stereoLabel?: string | null }
    return atom.stereoLabel
  })).toBe('&1')
  await expect(page.locator('[data-ketcher-editor]:visible')).toContainText(/AND|Enantiomer/)

  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [1] }))
  await page.getByTestId('mold-enhanced-stereo').click()
  await page.getByTestId('stereo-or').click()
  await expect.poll(() => page.evaluate(() => {
    const atom = [...window.ketcher!.editor.struct().atoms.values()][1] as unknown as { stereoLabel?: string | null }
    return atom.stereoLabel
  })).toBe('or1')
  await expect(page.locator('[data-ketcher-editor]:visible')).toContainText(/OR|Enantiomer/)
})

test('T06 enhanced stereo creates two real groups on two stereocenters', async ({}, testInfo) => {
  test.skip(isBrowser(), '桌面原生文件路径')
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  test.skip(!app, '桌面文件对话框与 .mold 目标路径')
  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](O)[C@H](F)Cl'))
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [1] }))
  await page.getByTestId('mold-enhanced-stereo').click()
  await page.getByTestId('stereo-and').click()
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [3] }))
  await page.getByTestId('mold-enhanced-stereo').click()
  await page.getByTestId('stereo-or').click()
  await expect.poll(() => page.evaluate(() => {
    const atoms = [...window.ketcher!.editor.struct().atoms.values()] as unknown as Array<{ stereoLabel?: string | null }>
    return { first: atoms[1].stereoLabel, second: atoms[3].stereoLabel }
  })).toEqual({ first: '&1', second: 'or1' })
  await expect(page.locator('[data-ketcher-editor]:visible')).toContainText('&1')
  await expect(page.locator('[data-ketcher-editor]:visible')).toContainText('or1')
  await page.screenshot({ path: testInfo.outputPath('t06-stereo-groups.png') })

  const target = testInfo.outputPath('t06-stereo-groups.mold')
  if (app) await mockSaveDialog(app, target, 'mold')
  await saveThroughToolbar(page)
  await expect.poll(() => readFile(target).then(() => true, () => false)).toBe(true)
  const files = unzipSync(new Uint8Array(await readFile(target)))
  const manifest = JSON.parse(strFromU8(files['manifest.json'])) as { extensions?: { style?: { showStereoFlags?: boolean } } }
  expect(manifest.extensions?.style?.showStereoFlags).toBe(true)
  const ket = JSON.parse(strFromU8(files['content.ket'])) as { mol0: { atoms: Array<{ stereoLabel?: string | null }> } }
  expect([ket.mol0.atoms[1].stereoLabel, ket.mol0.atoms[3].stereoLabel]).toEqual(['&1', 'or1'])

  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, target)
  }
  await page.getByRole('button', { name: '菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
  await expect(page).toHaveTitle('t06-stereo-groups.mold - 分子设计（MolDesign）')
  await expect(page.locator('[data-ketcher-editor]:visible')).toContainText('&1')
  await expect(page.locator('[data-ketcher-editor]:visible')).toContainText('or1')
})
