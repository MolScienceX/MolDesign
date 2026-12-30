import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp } from './helpers'

test.afterEach(closeApps)

async function openManager(page: Page, name = '样本模板插件') {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^插件/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name, exact: true }).click()
  return page.getByRole('dialog', { name })
}

test('安装本地模板插件，固定到顶栏并在停用后恢复原位置', async () => {
  const { app, page } = await launchApp()
  const source = test.info().outputPath('plugin-folder')
  await mkdir(source, { recursive: true })
  const mol = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    const content = await window.ketcher!.getMolfile()
    await window.ketcher!.setMolecule('')
    return content
  })
  await writeFile(path.join(source, 'ethanol.mol'), mol)
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify({
    id: 'example.templates', name: '样本模板插件', publisher: 'MolDesign test', version: '1.0.0', apiVersion: '1.1.0',
    contributions: [{ id: 'example.ethanol', type: 'template', name: '乙醇样本', category: 'organic', file: 'ethanol.mol' }],
  }))
  await app!.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] })
  }, source)

  const installer = await openManager(page, '插件安装')
  await installer.getByRole('button', { name: '安装模板插件', exact: true }).click()
  await expect(installer.getByRole('status')).toContainText('样本模板插件')
  await installer.getByRole('button', { name: '关闭', exact: true }).click()
  const manager = await openManager(page)
  await manager.getByRole('button', { name: '启用', exact: true }).click()
  await expect(manager.getByRole('button', { name: '停用', exact: true })).toBeEnabled()
  await manager.getByRole('button', { name: '关闭', exact: true }).click()

  await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: '固定到常用：样本模板插件', exact: true }).click()
  const pinned = page.locator('[data-toolbar-trigger="plugin.example.templates"]')
  await expect(pinned).toBeVisible()
  await pinned.click()
  await page.getByRole('button', { name: '乙醇样本', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '样本模板插件' })).toHaveCount(0)
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 300, y: 220 } })
  await expectStructure(page, 3, 2)

  await page.reload()
  await expect(pinned).toBeVisible()
  await (await openManager(page)).getByRole('button', { name: '停用', exact: true }).click()
  await expect(pinned).toHaveCount(0)
  await manager.getByRole('button', { name: '启用', exact: true }).click()
  await expect(pinned).toBeVisible()
  await manager.getByRole('button', { name: '卸载', exact: true }).click()
  await expect(pinned).toHaveCount(0)
})
