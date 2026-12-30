import { nmrContent } from './helpers'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, launchApp, mockSaveDialog, openNmr, selectEnglishForNextLaunch, waitForTabEditor } from './helpers'

test.beforeEach(() => {
  test.skip(test.info().project.name.startsWith('web'), '独立结果窗依赖 Electron BrowserWindow，Web 工作区由属性和核磁视图用例覆盖')
})

test.afterEach(closeApps)

const NATIVE = { nativePropertiesWindow: true as const }

async function openProperties(app: ElectronApplication, page: Page) {
  const flashes = await page.evaluateHandle(() => {
    const seen: string[] = []
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element && (node.matches('.chemical-properties-dialog') || node.querySelector('.chemical-properties-dialog'))) seen.push(node.nodeName)
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return { seen, observer }
  })
  const next = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await next
  await expect(result.getByTestId('properties-native-result')).toBeVisible({ timeout: 30_000 })
  expect(await flashes.evaluate(({ seen, observer }) => { observer.disconnect(); return seen })).toEqual([])
  await flashes.dispose()
  return result
}

async function closeProperties(app: ElectronApplication) {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(window => window.getTitle() === '基本属性')?.close()
  })
}

test('T04 rework: closing a native property window keeps the settings draft and other dialog', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await app.waitForEvent('window')
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await page.getByTestId('mold-app-settings').click()
  const field = page.getByRole('spinbutton', { name: '键长', exact: true })
  await field.fill('39')
  await closeProperties(app)
  await expect.poll(() => result.isClosed()).toBe(true)
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(field).toHaveValue('39')
})

test('T04 rework: source change after another dialog invalidates only the property result', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const result = await openProperties(app, page)
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await page.getByTestId('mold-app-settings').click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await expect(result.locator('.chemical-properties-result')).toContainText(/图稿或选区已变化/)
  await expect(result.locator('.chemical-properties-result__peaks')).toHaveCount(0)
  const replacement = await openProperties(app, page)
  await expect(replacement.locator('.chemical-properties-result__basic')).toContainText('C2 H6 O')
  await expect(replacement.locator('.chemical-properties-result__basic')).toContainText('g/mol')
})

test('T04 rework: switching to a second draft invalidates the old property result', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const result = await openProperties(app, page)
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect(result.locator('.chemical-properties-result')).toContainText(/图稿或选区已变化/)
  await expect(result.locator('.chemical-properties-result__peaks')).toHaveCount(0)
  const replacement = await openProperties(app, page)
  await expect(replacement.locator('.chemical-properties-result__basic')).toContainText('C2 H6 O')
})

test('T04 rework: English native properties title, g/mol and partial selection', async () => {
  test.setTimeout(180_000)
  const cn = await launchApp(NATIVE)
  await selectEnglishForNextLaunch(cn.page)
  await closeApps()
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const next = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Basic properties', exact: true }).click()
  const result = await next
  await expect(result.getByTestId('properties-native-title')).toHaveText('Basic properties')
  await expect(result.locator('.chemical-properties-result__peaks thead')).toContainText('g/mol')
  await expect(result.locator('.chemical-properties-result__axis-label').first()).toContainText('g/mol')
  await expect(result.locator('.chemical-properties-result__stick title').first()).toContainText('g/mol')
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await closeProperties(app)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
  const partialNext = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Basic properties', exact: true }).click()
  const partial = await partialNext
  await expect(partial.locator('.chemical-properties-result [role="status"]')).toContainText(/select|selection/i)
  await expect(partial.locator('.chemical-properties-result__peaks')).toHaveCount(0)
})

test('T04 rework: production native entry points open the same basic-properties result', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const openToolbar = async () => {
    const next = app.waitForEvent('window')
    await page.getByRole('button', { name: '基本属性', exact: true }).click()
    const result = await next
    await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
    await closeProperties(app)
    await expect.poll(() => result.isClosed()).toBe(true)
  }
  await openToolbar()
  const nextMenu = app.waitForEvent('window')
  await page.locator('.menu-hamburger').click()
  await page.getByRole('button', { name: /分析/ }).click()
  await page.locator('.full-menu-popup [data-command-id="structure.compute"]').click()
  const menuResult = await nextMenu
  await expect(menuResult.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await closeProperties(app)
  await expect.poll(() => menuResult.isClosed()).toBe(true)

  const nextNative = app.waitForEvent('window')
  const mainId = await app.browserWindow(page).then(handle => handle.evaluate(window => window.id))
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()!.getMenuItemById('structure.compute')!
    item.click(item, BrowserWindow.fromId(id)!, {})
  }, mainId)
  const nativeResult = await nextNative
  await expect(nativeResult.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await expect(nativeResult.locator('.chemical-properties-result__peaks thead')).toContainText('g/mol')
  await closeProperties(app)
})

test('T04 rework: two native menu invocations keep only the latest property window', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const mainId = await app.browserWindow(page).then(handle => handle.evaluate(window => window.id))
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()!.getMenuItemById('structure.compute')!
    const main = BrowserWindow.fromId(id)!
    item.click(item, main, {})
    item.click(item, main, {})
  }, mainId)
  await expect.poll(async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(window => window.getTitle() === '基本属性').length)).toBe(1)
  await expect.poll(async () => {
    for (const surface of app.windows()) {
      if (surface !== page && await surface.getByTestId('properties-native-result').count() > 0) return true
    }
    return false
  }).toBe(true)
  const properties = (await Promise.all(app.windows().filter(surface => surface !== page).map(async surface => ({
    surface, count: await surface.getByTestId('properties-native-result').count(),
  })))).find(item => item.count > 0)?.surface
  if (!properties) throw new Error('缺少属性窗页面')
  await expect(properties.locator('.chemical-properties-result__basic')).toContainText('C6 H6', { timeout: 30_000 })
  await expect.poll(async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(3)
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1)
})

test('T04 rework: failed native property-page load releases the window and falls back to workspace result', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const mainContentsId = await app.browserWindow(page).then(handle => handle.evaluate(window => window.webContents.id))
  await app.evaluate(({ session }, owner) => {
    ;(globalThis as any).__t04Block = true
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      if ((globalThis as any).__t04Block && details.webContentsId !== owner && details.resourceType === 'mainFrame') {
        ;(globalThis as any).__t04BlockedUrl = details.url
        callback({ cancel: true })
      } else callback({})
    })
  }, mainContentsId)
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as any).__t04BlockedUrl)).toBeTruthy()
  await expect.poll(async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(window => window.getTitle() === '基本属性').length)).toBe(0)
  expect(await app.evaluate(() => (globalThis as any).__propertiesResultWindowProbe.ids())).toHaveLength(0)
  await expect(page.locator('.chemical-properties-result__basic')).toContainText('C6 H6', { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await app.evaluate(() => { (globalThis as any).__t04Block = false })
  const reopened = await openProperties(app, page)
  await expect(reopened.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await expect.poll(async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(window => window.getTitle() === '基本属性').length)).toBe(1)
})

test('T04 rework: three rapid native invocations still converge on one latest window', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const mainId = await app.browserWindow(page).then(handle => handle.evaluate(window => window.id))
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()!.getMenuItemById('structure.compute')!
    const main = BrowserWindow.fromId(id)!
    item.click(item, main, {})
    item.click(item, main, {})
    item.click(item, main, {})
  }, mainId)
  await expect.poll(async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(window => window.getTitle() === '基本属性').length)).toBe(1)
  await expect.poll(async () => {
    for (const surface of app.windows()) {
      if (surface === page || surface.isClosed()) continue
      try {
        if (await surface.locator('.chemical-properties-result__basic').count() > 0) return true
      } catch {
        // 快速重开期间旧页面可能正被关闭；继续看剩余窗口。
      }
    }
    return false
  }).toBe(true)
})

test('T04 rework: NMR axis text stays readable at 920/620/460 and narrow exports remain valid', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp(NATIVE)
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const measurements: unknown[] = []
  for (const nucleus of ['1H', '13C'] as const) {
    const nmr = await openNmr(page, nucleus)
    await expect(nmrContent(nmr).locator('.nmr-shift-label').first()).toBeVisible({ timeout: 90_000 })
    const handle = await app.browserWindow(nmr)
    for (const [width, height] of [[920, 660], [620, 720], [460, 420]] as const) {
      await handle.evaluate((window, bounds) => window.setBounds({ ...window.getBounds(), ...bounds }), { width, height })
      await expect.poll(() => nmr.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width)
      await nmrContent(nmr).locator('.nmr-spectrum').scrollIntoViewIfNeeded()
      const readAxis = () => nmrContent(nmr).locator('.nmr-spectrum').evaluate((svg) => {
        const text = svg.querySelector('text')!
        const matrix = text.getScreenCTM()!
        const bounds = text.getBoundingClientRect()
        return { scale: matrix.a, fontSize: parseFloat(getComputedStyle(text).fontSize), rendered: parseFloat(getComputedStyle(text).fontSize) * matrix.a, height: bounds.height }
      })
      await expect.poll(async () => (await readAxis()).rendered).toBeGreaterThan(9.5)
      const reading = await readAxis()
      expect(reading.height).toBeGreaterThan(8)
      measurements.push({ nucleus, width, ...reading })
      await nmr.screenshot({ path: test.info().outputPath(`T04-${nucleus}-${width}.png`) })
    }
    for (const ext of ['svg', 'png'] as const) {
      const target = test.info().outputPath(`T04-narrow-${nucleus}.${ext}`)
      await mockSaveDialog(app, target, ext)
      await nmr.getByTestId('nmr-export-toggle').click()
      await nmr.getByTestId(`nmr-export-${ext}`).click()
      await expect.poll(() => readFile(target).then(() => true, () => false)).toBe(true)
      const bytes = await readFile(target)
      if (ext === 'svg') {
        const svg = bytes.toString('utf8')
        expect(svg).toContain('δ / ppm')
        expect(svg).toContain('class="nmr-text"')
      } else {
        expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      }
    }
    await handle.evaluate(window => window.maximize())
    await expect.poll(() => nmr.evaluate(() => window.innerWidth)).toBeGreaterThan(920)
    expect((await nmrContent(nmr).locator('.nmr-spectrum').evaluate(svg => (svg.querySelector('text')!.getScreenCTM()?.a ?? 1) * parseFloat(getComputedStyle(svg.querySelector('text')!).fontSize)))).toBeGreaterThan(9.5)
    await handle.evaluate(window => window.unmaximize())
    await expect.poll(() => nmr.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(460)
  }
  await writeFile(test.info().outputPath('T04-axis-measurements.json'), JSON.stringify(measurements, null, 2))
})
