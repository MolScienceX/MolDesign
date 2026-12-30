import { nmrContent } from './helpers'
import { expect, test } from '@playwright/test'
import { closeApps, launchApp, openNmr, triggerNmr } from './helpers'

test.beforeEach(() => {
  test.skip(test.info().project.name.startsWith('web'), '独立结果窗依赖 Electron BrowserWindow，Web 工作区由属性和核磁视图用例覆盖')
})

test.afterEach(closeApps)

test('T04 native basic properties window: title, same molecule result and g/mol units', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp({ nativePropertiesWindow: true })
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))

  const next = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await next
  await expect(result.getByTestId('properties-native-result')).toBeVisible()
  await expect(result.getByTestId('properties-native-title')).toHaveText('基本属性')
  const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => window.getTitle()))
  expect(title).toContain('基本属性')
  await expect(result.locator('.chemical-properties-result__basic tbody tr')).toHaveCount(4)
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('g/mol')
  await expect(result.locator('.chemical-properties-result__peaks thead')).toContainText('g/mol')
  await expect(result.locator('.chemical-properties-result__axis-label').first()).toContainText('g/mol')
  await expect(result.locator('.chemical-properties-result__peaks tbody tr').first()).toContainText('78.046950')
  await expect(result.locator('.chemical-properties-result__peaks tbody tr').first()).toContainText('100%')
  const bounds = await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows().filter(item => item.getTitle() === '基本属性')
    return window?.getBounds() ?? null
  })
  expect(bounds).not.toBeNull()
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => item.getTitle() === '基本属性')
    window?.close()
  })
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(item => item.getTitle() === '基本属性').length)).toBe(0)
  await expect(page.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/)
})

test('T04 native result windows: NMR and basic properties keep separate snapshots and close independently', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ nativePropertiesWindow: true })
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const next = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const properties = await next
  await expect(properties.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  const titles = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => window.getTitle()))
  expect(await titles()).toEqual(expect.arrayContaining(['分子谱学-核磁 (MolSpect-NMR)', '基本属性']))

  // 主稿切到乙醇：两扇只读结果窗保留打开瞬间的苯结果。
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1)
  await expect(properties.locator('.chemical-properties-result')).toContainText(/图稿或选区已变化|document or selection changed/i)

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(window => window.getTitle() === '分子谱学-核磁 (MolSpect-NMR)')?.close()
  })
  await expect.poll(async () => (await titles()).filter(title => title === '基本属性').length).toBe(1)
  await expect(properties.locator('.chemical-properties-result')).toContainText(/图稿或选区已变化|document or selection changed/i)
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(window => window.getTitle() === '基本属性')?.close()
  })
  await expect.poll(async () => (await titles()).filter(title => title === '基本属性').length).toBe(0)
})

test('T04 native basic properties window: long peak table uses the single window scrollbar', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp({ nativePropertiesWindow: true })
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('C'.repeat(20)))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const next = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await next
  await expect(result.locator('.chemical-properties-result__peaks tbody tr').first()).toBeVisible({ timeout: 30_000 })
  const dimensions = await result.locator('.properties-native-body').evaluate((body) => {
    const table = body.querySelector<HTMLElement>('.chemical-properties-result__table-scroll')!
    return { body: [body.clientHeight, body.scrollHeight], table: [table.clientHeight, table.scrollHeight] }
  })
  expect(dimensions.body[1]).toBeGreaterThan(dimensions.body[0])
  expect(dimensions.table[1]).toBe(dimensions.table[0])
  await result.locator('.properties-native-body').evaluate((body) => { body.scrollTop = body.scrollHeight })
  await expect(result.locator('.chemical-properties-result__peaks tbody tr').last()).toBeInViewport()
  await test.info().attach('native-long-peak-table.json', { body: JSON.stringify(dimensions, null, 2), contentType: 'application/json' })
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(item => item.getTitle() === '基本属性')?.close()
  })
})

test('T04 native basic properties window: resize and reopen replaces only its own window', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp({ nativePropertiesWindow: true })
  if (!app) throw new Error('需要桌面壳')
  const propertiesWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .filter(window => window.getTitle() === '基本属性').map(window => window.getBounds()))
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const first = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await first
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C6 H6')
  const resized = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => item.getTitle() === '基本属性')!
    window.setBounds({ ...window.getBounds(), width: 620, height: 580 })
    return window.getBounds()
  })
  expect(resized.width).toBe(620)
  expect(resized.height).toBe(580)
  expect((await propertiesWindows())[0]).toMatchObject({ width: 620, height: 580 })

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const second = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const replacement = await second
  await expect(replacement.locator('.chemical-properties-result__basic')).toContainText('C2 H6 O')
  await expect.poll(async () => (await propertiesWindows()).length).toBe(1)
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(item => item.getTitle() === '基本属性')?.close()
  })
  await expect.poll(async () => (await propertiesWindows()).length).toBe(0)
  await expect(page.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/)
})

for (const kind of ['基本属性', '核磁预测'] as const) {
  test('' + kind + '与主窗按钮等大，独立最小化、还原、最大化和关闭', async () => {
    test.setTimeout(180_000)
    const { app, page } = await launchApp({ nativePropertiesWindow: true })
    if (!app) throw new Error('需要桌面壳')
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    const result = kind === '核磁预测' ? await openNmr(page, '1H') : await Promise.all([
      app.waitForEvent('window'),
      page.getByRole('button', { name: '基本属性', exact: true }).click(),
    ]).then(([opened]) => opened)
    expect(result).not.toBe(page)
    await expect(result.locator('.nmr-native-result, .properties-native-result')).toBeVisible()
    const buttons = (surface: typeof page) => surface.locator('.window-controls button')
    const sizes = (surface: typeof page) => buttons(surface).evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect()
      const icon = node.querySelector('svg')!.getBoundingClientRect()
      return [rect.width, rect.height, icon.width, icon.height, icon.x - rect.x, icon.y - rect.y]
    }))
    const expected = await sizes(page)
    expect(expected).toHaveLength(3)
    expect(expected.every(row => row.join() === expected[0].join())).toBe(true)
    const logo = (surface: typeof page) => surface.locator('.shell-brand img')
    await expect(logo(result)).toBeVisible()
    await expect(logo(result)).toHaveAttribute('src', (await logo(page).getAttribute('src'))!)
    const logoSize = (surface: typeof page) => logo(surface).evaluate(img => [img.clientWidth, img.clientHeight])
    expect(await logoSize(result)).toEqual(await logoSize(page))
    await expect(buttons(result)).toHaveCount(3)
    const win = await app.browserWindow(result)
    await expect.poll(() => win.evaluate(w => w.isVisible())).toBe(true)
    // 部分窗口管理器默认最大化，先还原再核对窄窗尺寸。
    if (await win.evaluate(w => w.isMaximized())) {
      await buttons(result).nth(1).click()
      await expect.poll(() => win.evaluate(w => w.isMaximized())).toBe(false)
    }
    await win.evaluate(w => w.setSize(420, 420))
    await expect.poll(() => result.evaluate(() => window.innerWidth)).toBe(420)
    await expect.poll(() => sizes(result)).toEqual(expected)
    await buttons(result).nth(0).click()
    await expect.poll(() => win.evaluate(w => w.isMinimized())).toBe(true)
    await win.evaluate(w => w.restore())
    await expect.poll(() => win.evaluate(w => w.isMinimized())).toBe(false)
    await buttons(result).nth(1).click()
    await expect.poll(() => win.evaluate(w => w.isMaximized())).toBe(true)
    await expect.poll(() => sizes(result)).toEqual(expected)
    await buttons(result).nth(1).click()
    await expect.poll(() => win.evaluate(w => w.isMaximized())).toBe(false)
    await buttons(result).nth(2).click()
    await expect.poll(() => result.isClosed()).toBe(true)
    expect(await (await app.browserWindow(page)).evaluate(w => w.isVisible() && !w.isMinimized())).toBe(true)
  })
}

test('空图的核磁提示窗也使用主窗图标和等大按钮', async () => {
  const { page } = await launchApp()
  await triggerNmr(page, '1H')
  const panel = page.getByTestId('nmr-modal')
  await expect(panel.getByTestId('nmr-error-text')).toBeVisible()
  await expect(panel.locator('.nmr-titlebar img')).toHaveAttribute('src', (await page.locator('.shell-titlebar .shell-brand img').getAttribute('src'))!)
  await expect(panel.locator('.nmr-window-controls button svg')).toHaveCount(3)
  const sizes = await panel.locator('.nmr-window-controls button').evaluateAll(nodes =>
    nodes.map(n => [n.clientWidth, n.clientHeight]))
  expect(sizes).toEqual([[46, 42], [46, 42], [46, 42]])
  await panel.getByTestId('nmr-minimize').click()
  await expect(panel).toHaveClass(/minimized/)
  await panel.getByTestId('nmr-maximize').click()
  await expect(panel).toHaveClass(/maximized/)
  await panel.getByRole('button', { name: '关闭 NMR 预测' }).click()
  await expect(panel).toHaveCount(0)
})
