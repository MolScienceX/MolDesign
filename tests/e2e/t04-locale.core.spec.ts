import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, launchApp, selectEnglishForNextLaunch } from './helpers'

test.beforeEach(() => {
  test.skip(test.info().project.name.startsWith('web'), '独立结果窗依赖 Electron BrowserWindow，Web 工作区由属性和核磁视图用例覆盖')
})

test.afterEach(closeApps)

const NATIVE = { nativePropertiesWindow: true as const }

async function blockNextResultPage(app: ElectronApplication, page: Page): Promise<void> {
  const mainContentsId = await app.browserWindow(page).then(handle => handle.evaluate(window => window.webContents.id))
  await app.evaluate(({ session }, owner) => {
    ;(globalThis as any).__t04LocaleBlock = true
    ;(globalThis as any).__t04LocaleBlocked = null
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      if ((globalThis as any).__t04LocaleBlock && details.webContentsId !== owner && details.resourceType === 'mainFrame') {
        ;(globalThis as any).__t04LocaleBlocked = details.url
        callback({ cancel: true })
      } else callback({})
    })
  }, mainContentsId)
}

async function openFailure(app: ElectronApplication, page: Page, command: string) {
  const toast = page.getByTestId('toast')
  await page.getByRole('button', { name: command, exact: true }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as any).__t04LocaleBlocked)).toBeTruthy()
  await expect(page.locator('.chemical-properties-result__basic')).toContainText('C6 H6', { timeout: 30_000 })
  await expect(toast).toBeVisible({ timeout: 30_000 })
  return toast
}

async function diagnosticContains(page: Page, text: string): Promise<void> {
  const file = path.join(test.info().outputPath('user-data'), 'moldesign-renderer-diagnostic.log')
  await expect.poll(async () => readFile(file, 'utf8').then(body => body.includes(text), () => false), { timeout: 10_000 }).toBe(true)
}

test('T04 locale: Chinese fallback warning is localized and keeps technical details out', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await blockNextResultPage(app, page)
  const toast = await openFailure(app, page, '基本属性')
  const whole = await toast.innerText()
  expect(whole).toContain('注意基本属性独立窗口未能加载，结果已在工作区打开。')
  expect(whole).not.toContain('properties-result:open')
  expect(whole).not.toContain('ERR_BLOCKED_BY_CLIENT')
  expect(whole).not.toContain('Error invoking remote method')
  await expect(page.getByRole('table', { name: '常用属性', exact: true })).toContainText('C6 H6')
  await diagnosticContains(page, 'properties-result:open failed:')
  await diagnosticContains(page, 'ERR_BLOCKED_BY_CLIENT')
  await page.screenshot({ path: test.info().outputPath('zh-fallback.png') })
  await writeFile(test.info().outputPath('zh-fallback.json'), JSON.stringify({
    warning: whole,
    result: await page.locator('.chemical-properties-result__basic').innerText(),
    title: await page.getByRole('dialog').getAttribute('aria-label'),
  }, null, 2))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await app.evaluate(() => { (globalThis as any).__t04LocaleBlock = false })
  const reopened = app.waitForEvent('window')
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await reopened
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await expect.poll(() => app.evaluate(() => (globalThis as any).__propertiesResultWindowProbe.ids().length)).toBe(1)
})

test('T04 locale: English fallback warning, title, unit and technical diagnostic', async () => {
  test.setTimeout(180_000)
  const cn = await launchApp(NATIVE)
  await selectEnglishForNextLaunch(cn.page)
  await closeApps()
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await blockNextResultPage(app, page)
  const toast = await openFailure(app, page, 'Basic properties')
  const whole = await toast.innerText()
  expect(whole).toContain('Warning: Basic properties opened in the workspace because the separate window could not load.')
  expect(whole).not.toMatch(/[\u3400-\u9fff]/)
  expect(whole).not.toContain('properties-result:open')
  expect(whole).not.toContain('ERR_BLOCKED_BY_CLIENT')
  expect(whole).not.toContain('Error invoking remote method')
  await expect(page.getByRole('table', { name: 'Common properties', exact: true })).toContainText('C6 H6')
  await expect(page.locator('.chemical-properties-result__peaks thead')).toContainText('g/mol')
  await expect(page.locator('.chemical-properties-result__axis-label').first()).toContainText('g/mol')
  await diagnosticContains(page, 'properties-result:open failed:')
  await diagnosticContains(page, 'ERR_BLOCKED_BY_CLIENT')
  await page.screenshot({ path: test.info().outputPath('en-fallback.png') })
  await writeFile(test.info().outputPath('en-fallback.json'), JSON.stringify({
    warning: whole,
    result: await page.locator('.chemical-properties-result__basic').innerText(),
    title: await page.getByRole('dialog').getAttribute('aria-label'),
  }, null, 2))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await app.evaluate(() => { (globalThis as any).__t04LocaleBlock = false })
  const reopened = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Basic properties', exact: true }).click()
  const result = await reopened
  await expect(result.getByTestId('properties-native-title')).toHaveText('Basic properties')
  await expect.poll(() => app.evaluate(() => (globalThis as any).__propertiesResultWindowProbe.ids().length)).toBe(1)
})
