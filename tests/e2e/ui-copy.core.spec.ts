import { nmrContent, moveInNmr } from './helpers'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, openNmr } from './helpers'

test.afterEach(closeApps)

async function openMenuGroup(page: Page, group: string): Promise<void> {
  if (await page.locator('.menu-primary').count() === 0) {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
  }
  await page.locator('.menu-primary').getByRole('button', { name: new RegExp(`^${group}`) }).click()
  await expect(page.locator('.menu-command-list')).toBeVisible()
}

async function closeMenu(page: Page): Promise<void> {
  if (await page.locator('.menu-primary').count() > 0) {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
  }
}

test('帮助菜单不再重复，工具菜单有模板库与元素周期表', async () => {
  const { page } = await launchApp()
  await openMenuGroup(page, '工具')
  const tools = page.locator('.menu-command-list')
  await expect(tools.getByRole('button', { name: /^模板库/ })).toBeVisible()
  await expect(tools.getByRole('button', { name: /^元素周期表/ })).toBeVisible()
  await closeMenu(page)
  await openMenuGroup(page, '帮助')
  const help = page.locator('.menu-command-list')
  await expect(help.getByRole('button', { name: /关于/ })).toBeVisible()
  await expect(help.getByRole('button', { name: /使用帮助/ })).toHaveCount(0)
})

test('文件菜单一级可见另存为', async () => {
  const { page } = await launchApp()
  await openMenuGroup(page, '文件')
  const file = page.locator('.menu-command-list')
  await expect(file.getByRole('button', { name: /^保存/ })).toBeVisible()
  await expect(file.getByRole('button', { name: /^另存为/ })).toBeVisible()
})

test('关于页按产品、引擎、第三方依赖与数据许可分组，并可复制版本信息', async () => {
  const { app, page } = await launchApp()
  if (!app) {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  }
  await openMenuGroup(page, '帮助')
  await page.locator('.menu-command-list').getByRole('button', { name: /关于/ }).click()
  const dialog = page.locator('.about-dialog')
  await expect(dialog).toBeVisible()
  const product = dialog.getByTestId('about-product')
  await expect(product).toContainText('产品版本')
  await expect(product).toContainText('构建号')
  const { productVersion } = JSON.parse(readFileSync('package.json', 'utf8')) as { productVersion: string }
  await expect(product).toContainText(productVersion)
  const engine = dialog.getByTestId('about-engine')
  await expect(engine).toContainText('Ketcher')
  await expect(engine).toContainText('3.21.0')
  const thirdParty = dialog.getByTestId('about-third-party')
  await expect(thirdParty).toContainText('Ketcher 3.21.0')
  await expect(thirdParty).toContainText('React 18.3.1')
  await expect(thirdParty).toContainText('openchemlib-extended 6.0.0')
  await expect(thirdParty).toContainText('THIRD_PARTY_NOTICES.txt')
  const data = dialog.getByTestId('about-data-license')
  await expect(data).toContainText('nmrshiftdb2')
  await expect(data).toContainText('NMRShiftDB-DATA-LICENSE.txt')
  await expect(dialog.getByTestId('about-product-license')).toContainText('Apache-2.0')
  await expect(dialog.getByTestId('about-product-license')).toContainText('licenses/NOTICE.txt')
  const brand = '分子设计(MolDesign)名称与LOGO作为品牌标识使用时，需获得合法权利人许可。'
  await expect(dialog.getByText(brand, { exact: true })).toBeVisible()
  const copy = dialog.getByRole('button', { name: '复制版本信息' })
  await copy.click()
  await expect(dialog.getByRole('button', { name: '已复制' })).toBeVisible()
  const text = app
    ? await app.evaluate(({ clipboard }) => clipboard.readText())
    : await page.evaluate(() => navigator.clipboard.readText())
  for (const part of [brand, 'Ketcher 3.21.0', 'Apache-2.0', 'licenses/NOTICE.txt', 'licenses/APACHE-2.0.txt', 'openchemlib-extended', 'nmrshiftdb2', '构建号']) {
    expect(text).toContain(part)
  }
  // 窄窗内整页可滚动，分组标题与长说明仍可读（桌面窗最小 1024×700）。
  const width = 1024
  if (app) await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size.width, size.height), { width, height: 700 })
  else await page.setViewportSize({ width, height: 700 })
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
  const box = (await dialog.boundingBox())!
  expect(box.width).toBeLessThanOrEqual(width - 40)
  for (const id of ['about-product', 'about-engine', 'about-third-party', 'about-data-license']) {
    await dialog.getByTestId(id).scrollIntoViewIfNeeded()
    await expect(dialog.getByTestId(id)).toBeVisible()
  }
  await page.screenshot({ path: test.info().outputPath(`about-${test.info().project.name}.png`) })
})

test('NMR 谱图 hover 命中峰值，位移标签互不重叠', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const nmrPage = await openNmr(page, '1H')
  const modal = nmrPage.getByTestId('nmr-modal')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(modal).locator('.nmr-shift-label')).toHaveCount(3)

  const boxes = await nmrContent(modal).locator('.nmr-shift-label').evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }))
  for (let first = 0; first < boxes.length; first += 1) {
    for (let second = first + 1; second < boxes.length; second += 1) {
      const a = boxes[first]
      const b = boxes[second]
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
      expect(overlap).toBe(false)
    }
  }

  const spectrum = nmrContent(modal).locator('svg.nmr-spectrum')
  const peakPath = await nmrContent(modal).locator('path[data-nmr-peak]').first().getAttribute('d')
  const peakX = Number(/^M([-\d.]+)/.exec(peakPath ?? '')?.[1] ?? '0')
  // 用 SVG 自己的 CTM 换算（含 preserveAspectRatio 留白），不要手算 viewBox 映射
  const point = await spectrum.evaluate((element, x) => {
    const matrix = (element as SVGSVGElement).getScreenCTM()
    if (!matrix) return null
    const mapped = new DOMPoint(x, 100).matrixTransform(matrix)
    return { x: mapped.x, y: mapped.y }
  }, peakX)
  if (!point) throw new Error('谱图不可见')
  await moveInNmr(nmrPage, modal, point)
  await expect(nmrContent(modal).locator('.nmr-peak.active')).toHaveCount(1)
})

test('NMR 弹窗标题用 ¹H，页脚单行且许可说明可展开', async () => {
  const { page } = await launchApp()
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 380, y: 260 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  const nmrPage = await openNmr(page, '1H')
  const modal = nmrPage.getByTestId('nmr-modal')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(modal).toContainText('¹H NMR 预测')
  await expect(nmrContent(modal)).not.toContainText('HOSE 本地查表')
  const footer = nmrContent(modal).locator('footer')
  await expect(footer).toContainText('nmrshiftdb2 Database License')
  await expect(footer).not.toContainText('sourceforge.net')
  await nmrContent(modal).getByRole('button', { name: '数据许可说明' }).click()
  const popover = nmrContent(modal).locator('.nmr-license-popover')
  await expect(popover).toContainText('nmrshiftdb2 Database License')
  await expect(popover).toContainText('sourceforge.net')
})

test('完整菜单：分析一级、结构只留改图、文本直接列命令、插件分组列出管理入口', async () => {
  const { app, page } = await launchApp()
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  const primary = page.locator('.menu-primary')
  const list = page.locator('.menu-command-list')
  const primaryNames = await primary.getByRole('button').allTextContents()
  expect(primaryNames.map((name) => name.replace(/[▸\s]/g, ''))).toEqual([
    '文件', '编辑', '视图', '结构', '分析', '文本', '工具', '插件', '窗口', '帮助', '语言',
  ])

  await primary.getByRole('button', { name: /^结构/ }).click()
  await expect(list).toContainText('结构式美化')
  await expect(list).toContainText('结构透视')
  await expect(list).toContainText('芳香化')
  await expect(list).not.toContainText('计算 CIP')
  await expect(list).not.toContainText('搜索')
  // 左、右、下栏已有的绘图工具不再作为结构菜单重复项。
  for (const id of ['bond.single', 'bracket.square', 'reaction.chargePlus', 'template.benzene', 'select:rectangle']) {
    await expect(list.locator(`[data-command-id="${id}"]`), id).toHaveCount(0)
  }

  await primary.getByRole('button', { name: /^分析/ }).click()
  await expect(list.locator('[data-command-id="structure.compute"]')).toContainText('基本属性')
  await expect(list.locator('[data-command-id="structure.check"]')).toContainText('检查结构')
  await list.getByRole('button', { name: /^NMR谱学预测/ }).click()
  await expect(list).toContainText('¹H 预测')
  await expect(list).toContainText('¹³C 预测')
  await expect(list).not.toContainText('计算 CIP')

  await primary.getByRole('button', { name: /^文本/ }).click()
  const textIds = await list.locator('[data-command-id]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.commandId))
  expect(textIds).toEqual([
    'text.format', 'text.bold', 'text.italic', 'text.underline', 'text.subscript', 'text.superscript',
    'text.alignLeft', 'text.alignCenter', 'text.alignRight', 'text.alignJustify', 'text.symbols',
  ])
  await expect(list.locator('[data-command-id="text.symbols"]')).toContainText('符号')
  // 没有文字目标时文字格式命令禁用并给出原因，而不是可点却没有动作。
  await expect(list.locator('[data-command-id="text.bold"]')).toBeDisabled()
  await expect(list.locator('[data-command-id="text.alignJustify"]')).toBeDisabled()
  await expect(list.locator('[data-command-id="text.format"]')).toBeEnabled()

  await primary.getByRole('button', { name: /^插件/ }).click()
  await expect(list.locator('[data-command-id="plugins.general"]')).toHaveCount(0)
  await expect(list.getByRole('button').first()).toHaveText('插件安装')
  const pluginHeading = list.getByText('插件管理', { exact: true })
  await expect(pluginHeading).toBeVisible()
  await expect(pluginHeading).toHaveCSS('border-top-width', '0px')
  await expect(list.getByRole('button').first()).toHaveCSS('border-bottom-width', '0px')
  await expect(list.getByRole('separator')).toHaveCount(0)
  await expect(list.getByRole('button', { name: '插件管理', exact: true })).toHaveCount(0)
  await expect(list.getByRole('group', { name: '插件管理' }).getByRole('button', { name: 'MolSpect-NMR-offline' })).toBeVisible()
  if (app) await expect(page.locator('.window-controls button svg')).toHaveCount(3)
  await page.screenshot({ path: test.info().outputPath(`menu-groups-${test.info().project.name}.png`) })
})

test('结构菜单颜色对选中对象打开面板，取消后图稿不变', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const before = await page.evaluate(() => window.ketcher!.getKet())
  await openMenuGroup(page, '结构')
  await page.locator('.menu-command-list [data-command-id="structure.color"]').click()
  const dialog = page.getByRole('dialog', { name: '颜色', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
  await page.screenshot({ path: test.info().outputPath(`color-menu-${test.info().project.name}.png`) })
})
