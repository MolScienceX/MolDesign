import { chromium, test, expect } from '@playwright/test'
import { closeApps, launchApp, openNmr } from './helpers'

test.afterEach(closeApps)

test('management and native menu respect disabling and emergency revocation', async () => {
  test.setTimeout(180000)
  const { app, page } = await launchApp()
  const open = async () => {
    await page.bringToFront()
    await page.getByRole('button', { name: '≡ 菜单' }).click({ timeout: 10000 })
    await page.locator('.menu-primary').getByRole('button', { name: /^插件/ }).click({ timeout: 10000 })
    await page.locator('[data-command-id="plugins.officialNmr"]').click({ timeout: 10000 })
  }
  const manager = page.getByRole('dialog', { name: 'MolSpect-NMR-offline' })
  const native = async () => app?.evaluate(({ Menu }) => ['nmr-h1', 'nmr-c13'].map(id => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    return { enabled: item?.enabled, label: item?.label }
  }))
  await open()
  await expect(manager.getByText('已启用', { exact: true })).toBeVisible()
  if (app && !process.env.MOLDESIGN_EXECUTABLE) {
    // Only the disposable diagnostic profile, never an installed application.
    await manager.getByRole('button', { name: '卸载', exact: true }).click()
    await manager.getByRole('button', { name: '确认卸载' }).click()
    await expect(manager.getByRole('status')).toHaveText('未安装')
    for (const item of (await native())!) {
      expect(item.enabled).toBe(false)
      expect(item.label).toContain('未安装')
    }
    await manager.locator('input[type=file]').setInputFiles('dist-test/renderer/MolSpect-NMR-offline.zip')
    await expect(manager.getByRole('status')).toHaveText('已启用', { timeout: 30000 })
  }
  await manager.getByRole('button', { name: '停用', exact: true }).click()
  await expect(manager.getByText('已停用', { exact: true })).toBeVisible()
  if (app) for (const item of (await native())!) {
    expect(item.enabled).toBe(false)
    expect(item.label).toContain('已停用')
  }
  await manager.getByRole('button', { name: '启用', exact: true }).click()
  await expect(manager.getByText('已启用', { exact: true })).toBeVisible()
  if (app) expect((await native())!.every(item => item.enabled)).toBe(true)
  await manager.getByRole('button', { name: '关闭', exact: true }).click()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const surface = await openNmr(page, '1H')
  await expect(surface.getByTestId('nmr-copy-peaks')).toBeVisible({ timeout: 60000 })
  await open()
  await expect(manager.getByTestId('official-windows')).toHaveText('1')
  await manager.getByRole('button', { name: '卸载', exact: true }).click()
  await manager.getByRole('button', { name: '取消' }).click()
  await manager.getByRole('button', { name: '紧急撤权', exact: true }).click()
  await expect(manager.getByText('已启用', { exact: true })).toBeVisible()
  await manager.getByRole('button', { name: '确认撤权' }).click()
  await expect(manager.getByText('授权已撤销', { exact: true })).toBeVisible()
  await expect(manager.getByTestId('official-windows')).toHaveText('0', { timeout: 10000 })
  if (app) await expect.poll(() => surface.isClosed()).toBe(true)
  else await expect(page.getByTestId('nmr-modal')).toHaveCount(0)
})

test('production Web refuses a damaged first download and counts a second page', async ({}, info) => {
  test.skip(info.project.name !== 'web-prod', 'Production online trial')
  test.setTimeout(180000)
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    let downloads = 0
    let damaged = true
    await context.route('**/MolSpect-NMR-offline.zip', async route => {
      if (!damaged) { downloads++; return route.continue() }
      const response = await route.fetch()
      const bytes = await response.body()
      bytes[bytes.length - 1] ^= 1
      await route.fulfill({ response, body: bytes })
    })
    await page.goto(process.env.MOLDESIGN_WEB_URL ?? 'http://127.0.0.1:5218/')
    const button = page.getByRole('button', { name: 'NMR谱学预测', exact: true })
    await expect(button).toHaveAttribute('title', /无法读取|校验失败/, { timeout: 30000 })
    await expect(button).toBeDisabled()
    damaged = false
    await expect(button).toBeEnabled({ timeout: 30000 })
    expect(downloads).toBe(1)
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await openNmr(page, '1H')
    await expect(page.getByTestId('nmr-copy-peaks')).toBeVisible({ timeout: 60000 })
    const other = await context.newPage()
    await other.goto(page.url())
    await other.getByRole('button', { name: '≡ 菜单' }).click()
    await other.locator('.menu-primary').getByRole('button', { name: /^插件/ }).click()
    await other.locator('[data-command-id="plugins.officialNmr"]').click()
    await expect(other.getByTestId('official-windows')).toHaveText('1', { timeout: 30000 })
    await page.close()
    await expect(other.getByTestId('official-windows')).toHaveText('0', { timeout: 10000 })
    expect(downloads).toBe(1)
  } finally { await browser.close() }
})
