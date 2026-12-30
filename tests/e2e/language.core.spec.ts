import { test, expect, type Download } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { closeApps, expectStructure, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor, continueFromSavedCopy } from './helpers'

test.afterEach(closeApps)

async function openLanguageMenu(page: import('@playwright/test').Page) {
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('menu-group-language').click()
}

async function closeMenu(page: import('@playwright/test').Page) {
  await page.locator('.menu-hamburger').click()
}

test('语言偏好保留当前图稿，下次启动切换完整菜单、原生菜单和绘图工具', async () => {
  let { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
  const before = {
    ket: await page.evaluate(() => window.ketcher!.getKet()),
    selection: await page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])]),
    history: await page.evaluate(() => window.ketcher!.editor.historyPtr),
    title: await page.title(),
    state: await page.getByTestId('document-state').innerText(),
  }
  await expectStructure(page, 3, 2)

  // 语言入口在完整菜单：当前语言 + 另一种语言，选择后提示下次启动生效。
  await openLanguageMenu(page)
  await expect(page.getByTestId('menu-language-zh-CN')).toContainText('当前')
  await expect(page.getByTestId('menu-language-en')).toContainText('English')
  await page.getByTestId('menu-language-en').click()
  await expect(page.getByTestId('menu-language-hint')).toContainText('下次启动时生效')
  await expect(page.getByTestId('menu-language-en')).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await closeMenu(page)
  // 样式设计打开即图稿样式，旧语言入口与「通用」页签均已移除。
  await page.getByTestId('mold-app-settings').click()
  await expect(page.getByRole('dialog', { name: '样式设计', exact: true })).toBeVisible()
  await expect(page.getByTestId('ui-language')).toHaveCount(0)
  await page.getByTestId('close-window-button').click()

  // 切换语言不碰图稿、选区、撤销位置、修改星号或文件标题。
  expect(await page.evaluate(() => window.ketcher!.getKet())).toEqual(before.ket)
  expect(await page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])])).toEqual(before.selection)
  expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(before.history)
  expect(await page.title()).toBe(before.title)
  await expect(page.getByTestId('document-state')).toHaveText(before.state)
  await expectStructure(page, 3, 2)

  if (app) {
    await closeApps()
    const relaunched = await launchApp()
    app = relaunched.app
    page = relaunched.page
    expect(await app!.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label))).toContain('File')
  } else {
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
  }

  // 下次启动：页面、原生菜单、完整菜单、绘图工具均英文。
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('document-state')).toHaveText('Document saved')
  await expect(page.getByTestId('editor-status')).toHaveText('Molecular structure editor ready')
  await expect(page).toHaveTitle('Untitled - 分子设计（MolDesign）')
  await expect(page.getByTestId('mold-bonds')).toHaveAttribute('aria-label', 'Single bond')
  await expect(page.locator('.command-pinned [data-toolbar-trigger="group.nmr"]')).toHaveAttribute('title', 'NMR prediction')
  // 标题栏中英文字段：标签组名、新建、打开、关标签和窗口按钮的 title/可访问名。
  await expect(page.locator('.document-tabs')).toHaveAttribute('aria-label', 'Document tabs')
  await expect(page.getByTestId('new-document-tab')).toHaveAttribute('title', 'New document')
  await expect(page.getByTestId('new-document-tab')).toHaveAttribute('aria-label', 'New document')
  await expect(page.locator('.open-document-button')).toHaveAttribute('title', 'Open file')
  await page.locator('.new-document-button').hover()
  await expect(page.locator('.new-document-button')).toHaveAttribute('title', 'New document')
  await expect(page.locator('.document-tab-close').first()).toHaveAttribute('title', 'Close tab')
  await expect(page.locator('.document-tab-close').first()).toHaveAttribute('aria-label', 'Close tab')
  if (app) {
    await expect(page.locator('.window-controls button').nth(0)).toHaveAttribute('title', 'Minimize')
    await expect(page.locator('.window-controls button').nth(1)).toHaveAttribute('title', 'Maximize or restore')
    await expect(page.locator('.window-controls button').nth(2)).toHaveAttribute('title', 'Close')
  }

  // 绘图工具、模板/箭头选择器、快捷键表的英文提示与取消行为。
  await page.getByTestId('mold-bonds').hover()
  await expect(page.getByTestId('mold-bonds')).toHaveAttribute('title', 'Single bond')
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toHaveAttribute('aria-label', 'Template categories')
  await expect(page.getByTestId('template-search')).toHaveAttribute('aria-label', 'Search templates')
  await page.getByTestId('template-group-Rings').click()
  await expect(page.getByTestId('template-structure-panel')).toHaveAttribute('aria-label', 'Template structures')
  await page.getByTitle('Close template structures').click()
  await expect(page.getByTestId('template-structure-panel')).toHaveCount(0)
  await page.getByTitle('Collapse template library').click()
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await page.locator('.left-tool-panel').getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  await expect(page.getByTestId('arrow-kind-popover')).toHaveAttribute('aria-label', 'Reaction arrow type')
  await expect(page.getByTestId('arrow-kind-popover').locator('h3').first()).toHaveText('One-way')
  await expect(page.getByTestId('arrow-kind-popover').locator('h3').last()).toHaveText('Mechanism and others')
  await expect(page.getByTestId('arrow-kind-filled-triangle')).toHaveAttribute('title', 'Filled triangle arrow')
  await page.getByTestId('arrow-kind-popover').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByTestId('arrow-kind-popover')).toHaveCount(0)

  await page.getByTestId('mold-bonds').click()
  const drawCanvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const drawBounds = await drawCanvas.boundingBox()
  if (!drawBounds) throw new Error('画布不可见')
  await page.mouse.move(drawBounds.x + 360, drawBounds.y + 360)
  await page.mouse.down()
  await page.mouse.move(drawBounds.x + 440, drawBounds.y + 360, { steps: 5 })
  await page.mouse.up()
  await expectStructure(page, 2, 1)
  await page.keyboard.press('Control+z')
  await expectStructure(page, 0, 0)

  await page.locator('.menu-hamburger').click()
  await page.locator('.menu-primary').getByRole('button', { name: 'Help', exact: false }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click()
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(shortcuts).toBeVisible()
  await expect(shortcuts.locator('th').nth(0)).toHaveText('Action')
  await expect(shortcuts.locator('th').nth(1)).toHaveText('Shortcut')
  await shortcuts.getByTestId('close-window-button').click()
  await expect(shortcuts).toHaveCount(0)

  await page.locator('.menu-hamburger').click()
  await expect(page.locator('.menu-primary')).toContainText('File')
  await expect(page.getByTestId('menu-group-language')).toContainText('Language')
  await page.getByTestId('menu-group-language').click()
  await expect(page.getByTestId('menu-language-en')).toContainText('current')
  await expect(page.getByTestId('menu-language-en')).not.toContainText('preview')
  await expect(page.getByTestId('menu-language-hint')).toHaveText('Applies at the next launch.')
  await expect(page.getByTestId('menu-language-zh-CN')).toBeVisible()

  // 英文下换回中文，仍提示下次启动。
  await page.getByTestId('menu-language-zh-CN').click()
  await expect(page.getByTestId('menu-language-hint')).toContainText('next launch')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await closeMenu(page)

  if (app) {
    await closeApps()
    const relaunched = await launchApp()
    app = relaunched.app
    page = relaunched.page
    expect(await app!.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label))).toContain('文件')
  } else {
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
  }

  // 换回中文后的页面、菜单、语言入口和绘图工具。
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  await expect(page.getByTestId('mold-bonds')).toHaveAttribute('aria-label', '单键')
  await expect(page.locator('.document-tabs')).toHaveAttribute('aria-label', '文档标签')
  await expect(page.getByTestId('new-document-tab')).toHaveAttribute('title', '新建文档')
  await expect(page.locator('.open-document-button')).toHaveAttribute('title', '打开文件')
  await expect(page.locator('.document-tab-close').first()).toHaveAttribute('title', '关闭标签页')
  if (app) {
    await expect(page.locator('.window-controls button').nth(0)).toHaveAttribute('title', '最小化')
    await expect(page.locator('.window-controls button').nth(1)).toHaveAttribute('title', '最大化或还原')
    await expect(page.locator('.window-controls button').nth(2)).toHaveAttribute('title', '关闭')
  }
  await page.locator('.menu-hamburger').click()
  await expect(page.getByTestId('menu-group-language')).toContainText('语言')
  await expect(page.locator('.menu-primary')).toContainText('文件')
  await page.getByTestId('menu-group-language').click()
  await expect(page.getByTestId('menu-language-zh-CN')).toContainText('当前')
  await expect(page.getByTestId('menu-language-hint')).toHaveText('下次启动时生效。')
  await expect(page.getByTestId('menu-language-en')).toBeVisible()
  await closeMenu(page)

  // 中文下同样逐个打开模板、箭头和快捷键表，确认名称与取消行为。
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toHaveAttribute('aria-label', '模板分类')
  await expect(page.getByTestId('template-search')).toHaveAttribute('aria-label', '搜索模板')
  await page.getByTitle('收起模板库').click()
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await page.locator('.left-tool-panel').getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  await expect(page.getByTestId('arrow-kind-popover')).toHaveAttribute('aria-label', '反应箭头类型')
  await expect(page.getByTestId('arrow-kind-popover').locator('h3').last()).toHaveText('机理与其他')
  await page.getByTestId('arrow-kind-popover').getByTitle('关闭').click()
  await expect(page.getByTestId('arrow-kind-popover')).toHaveCount(0)
  await page.locator('.menu-hamburger').click()
  await page.locator('.menu-primary').getByRole('button', { name: '帮助', exact: false }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '快捷键一览', exact: true }).click()
  const shortcutsZh = page.getByRole('dialog', { name: '快捷键一览' })
  await expect(shortcutsZh).toBeVisible()
  await expect(shortcutsZh.locator('th').nth(0)).toHaveText('功能')
  await expect(shortcutsZh.locator('th').nth(1)).toHaveText('快捷键')
  await shortcutsZh.getByTestId('close-window-button').click()
  await expect(shortcutsZh).toHaveCount(0)

  // 用户发起的关闭仍走未保存保护：取消后窗口和图稿保持。
  if (app) {
    await page.evaluate(() => window.ketcher!.setMolecule('CCN'))
    await openLanguageMenu(page)
    await page.getByTestId('menu-language-en').click()
    await closeMenu(page)
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false })
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    await page.waitForTimeout(400)
    expect(page.isClosed()).toBe(false)
    await expect(page).toHaveTitle(/^\*未命名 - 分子设计（MolDesign）$/)
    await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
    await expectStructure(page, 3, 2)
  }
})

test('英文周期表与模板分组：元素提示、组别名搜索、自定义/最近数据和原名', async () => {
  test.setTimeout(120_000)
  let { app, page } = await launchApp()
  await openLanguageMenu(page)
  await page.getByTestId('menu-language-en').click()
  await closeMenu(page)
  if (app) {
    await closeApps()
    const relaunched = await launchApp()
    app = relaunched.app
    page = relaunched.page
  } else {
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')

  // 周期表与扩展表内部名称、提示随会话语言。
  await page.getByTestId('mold-right-toolbar').getByTestId('mold-period-table').click()
  const periodPicker = page.getByTestId('period-picker')
  await expect(periodPicker).toHaveAttribute('aria-label', 'Periodic table')
  await page.screenshot({ path: test.info().outputPath('en-period-table.png') })
  await expect(periodPicker.getByTestId('period-element-H')).toHaveAttribute('title', 'Hydrogen (H)')
  await expect(periodPicker.getByTestId('period-element-H')).toContainText('H')
  await page.getByTestId('mold-right-toolbar').getByTestId('mold-period-table').click()
  await expect(periodPicker).toHaveCount(0)

  await page.getByTestId('mold-right-toolbar').getByTestId('mold-extended-table').click()
  const extendedPicker = page.getByTestId('extended-picker')
  await expect(extendedPicker).toHaveAttribute('aria-label', 'Extended periodic table')
  await expect(extendedPicker.locator('summary').first()).toHaveText('Atom Generics')
  await expect(extendedPicker.locator('summary')).toContainText(['Atom Generics', 'Group Generics'])
  await page.getByTestId('mold-right-toolbar').getByTestId('mold-extended-table').click()
  await expect(extendedPicker).toHaveCount(0)

  // 「芳香族」与 Aromatics 在英文会话命中同一批 18 个模板。
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toHaveAttribute('aria-label', 'Template categories')
  await expect(page.getByTestId('template-group-recent')).toHaveCount(0)
  const search = page.getByTestId('template-search')
  await search.fill('芳香族')
  await expect(page.locator('.template-card')).toHaveCount(18, { timeout: 20_000 })
  await expect(page.getByTestId('template-structure-panel').locator('header strong')).toHaveText('Search results (18)')
  await page.screenshot({ path: test.info().outputPath('en-template-search-18.png') })
  const chineseIds = await page.locator('[data-testid^="template-select-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
  await search.fill('Aromatics')
  await expect(page.locator('.template-card')).toHaveCount(18, { timeout: 20_000 })
  const englishIds = await page.locator('[data-testid^="template-select-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
  expect(englishIds).toEqual(chineseIds)
  expect(englishIds.length).toBe(18)

  // 自定义空状态，以及最近分组有数据。
  await page.getByTestId('template-group-custom').click()
  await expect(page.getByTestId('template-structure-panel').locator('header strong')).toHaveText('My templates')
  await expect(page.getByTestId('template-structure-panel').locator('.template-empty')).toContainText('Select a structure on the canvas')
  await page.getByTitle('Close template structures').click()
  await search.fill('benzene')
  await expect(page.getByTestId('template-select-official-218-benzene')).toBeVisible({ timeout: 20_000 })
  const benzeneCard = page.getByTestId('template-select-official-218-benzene')
  await benzeneCard.click()
  await expect(benzeneCard).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 760, y: 520 } })
  await expectStructure(page, 6, 6, 20_000)
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-group-recent')).toBeVisible()
  if (await page.getByTestId('template-structure-panel').count() === 0) await page.getByTestId('template-group-recent').click()
  await expect(page.getByTestId('template-structure-panel').locator('header strong')).toHaveText('Recently used')
  await expect(page.locator('.template-card')).toHaveCount(1)

  // 通过真实右键入口保存自定义模板；二级标题用英文，原中文自动名不翻译。
  await page.getByTitle('Close template structures').click()
  await page.getByTitle('Collapse template library').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.locator('[data-ketcher-editor]:visible [data-atom-id]').first().click({ button: 'right', force: true })
  await page.locator('.context-menu').getByRole('menuitem', { name: 'Store in template library', exact: true }).click()
  const customGroup = page.getByTestId('template-group-custom')
  await expect(customGroup).toContainText('1', { timeout: 15_000 })
  if (!(await customGroup.getAttribute('class'))?.includes('active')) await customGroup.click()
  const customHeader = page.getByTestId('template-structure-panel').locator('header strong')
  await expect(customHeader).toHaveText('My templates', { timeout: 10_000 })
  await expect(page.locator('.template-card')).toHaveCount(1, { timeout: 15_000 })
  const customTitle = await page.locator('.template-card .template-preview').first().getAttribute('title')
  expect(customTitle).toContain('My template')
  expect(customTitle).not.toContain('我的模板')
  await page.getByTitle('Close template structures').click()
  await page.getByTitle('Collapse template library').click()
  await page.keyboard.press('Control+z')
  await expectStructure(page, 0, 0)
})

test('两种图稿：已保存 A 的原件与未保存 B 在语言切换和待生效撤销后保持', async () => {
  const { app, page } = await launchApp()
  const target = test.info().outputPath('language-a.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
  let aSelection = await page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])])
  let aHistory = await page.evaluate(() => window.ketcher!.editor.historyPtr)

  if (app) await mockSaveDialog(app, target, 'mold')
  const download = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[name="filename"]').fill('language-a.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await download!).saveAs(target)
  }
  await continueFromSavedCopy(page, target)
  if (!app) {
    // Web 从下载的副本继续，选区和撤销位置以重开后的为准。
    await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
    aSelection = await page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])])
    aHistory = await page.evaluate(() => window.ketcher!.editor.historyPtr)
  }
  await expect(page).toHaveTitle('language-a.mold - 分子设计（MolDesign）')
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  const aBytes = await readFile(target)

  // B：不同结构、选中部分、保持未保存。
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await waitForTabEditor(page, page.locator('.document-tab').nth(1))
  const bCanvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bBounds = await bCanvas.boundingBox()
  if (!bBounds) throw new Error('画布不可见')
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  await page.mouse.move(bBounds.x + 300, bBounds.y + 300)
  await page.mouse.down()
  await page.mouse.move(bBounds.x + 380, bBounds.y + 300, { steps: 5 })
  await page.mouse.up()
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1] }))
  const bStruct = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    return {
      atoms: [...struct.atoms.values()].map((atom) => ({ label: atom.label, x: atom.pp.x, y: atom.pp.y })),
      bonds: [...struct.bonds.values()].map((bond) => ({ type: bond.type, begin: bond.begin, end: bond.end })),
    }
  })
  await expect(page).toHaveTitle(/^\*未命名 - 分子设计（MolDesign）$/)
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')

  // 回到 A：选区、撤销位置、文件标题保持不变。
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.locator('.document-tab').first())
  await expect(page).toHaveTitle('language-a.mold - 分子设计（MolDesign）')
  expect(await page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])])).toEqual(aSelection)
  expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(aHistory)

  // 重启前先选 English 再改回简体中文：待生效标记撤销，应用仍为中文。
  await openLanguageMenu(page)
  await page.getByTestId('menu-language-en').click()
  await expect(page.getByTestId('menu-language-en')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('menu-language-zh-CN').click()
  await expect(page.getByTestId('menu-language-zh-CN')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('menu-language-en')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('menu-language-hint')).toHaveText('下次启动时生效。')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await closeMenu(page)

  // 后台 B 的星号、结构、选区不被语言切换影响。
  await page.locator('.document-tab-name').nth(1).click()
  await waitForTabEditor(page, page.locator('.document-tab').nth(1))
  await expect(page.locator('.document-tab-name').nth(1)).toContainText('*')
  expect(await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    return {
      atoms: [...struct.atoms.values()].map((atom) => ({ label: atom.label, x: atom.pp.x, y: atom.pp.y })),
      bonds: [...struct.bonds.values()].map((bond) => ({ type: bond.type, begin: bond.begin, end: bond.end })),
    }
  })).toEqual(bStruct)

  // 回 A：标题原路径、文件字节、选区和撤销位置不变。
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.locator('.document-tab').first())
  await expect(page).toHaveTitle('language-a.mold - 分子设计（MolDesign）')
  expect((await readFile(target)).equals(aBytes)).toBe(true)
  expect(await page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])])).toEqual(aSelection)
  expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(aHistory)

  // 用户关闭时仍有未保存的 B：取消退出后窗口、A、B 均保持。
  if (app) {
    await page.locator('.document-tab-name').nth(1).click()
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false })
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    await page.waitForTimeout(400)
    expect(page.isClosed()).toBe(false)
    await expect(page.locator('.document-tab-name').nth(0)).toContainText('language-a.mold')
    await expect(page.locator('.document-tab-name').nth(1)).toContainText('*')
    await page.locator('.document-tab-name').first().click()
    await expect(page).toHaveTitle('language-a.mold - 分子设计（MolDesign）')
    expect((await readFile(target)).equals(aBytes)).toBe(true)
  }
})

test('英文有损导出入口：取消保护当前图稿与原文件，确认后才写临时输出', async () => {
  test.setTimeout(120_000)
  let { app, page } = await launchApp()
  await openLanguageMenu(page)
  await page.getByTestId('menu-language-en').click()
  await closeMenu(page)
  if (app) {
    await closeApps()
    const relaunched = await launchApp()
    app = relaunched.app
    page = relaunched.page
  } else {
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  const downloads: Download[] = []
  if (!app) page.on('download', (download) => downloads.push(download))

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 320, y: 220 } })
  await page.getByTestId('inline-text-editor').fill('note')
  await page.getByTestId('inline-text-editor').press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)

  const originalTarget = test.info().outputPath('lossy-original.mol')
  await writeFile(originalTarget, 'original-bytes')

  async function saveAsMold(target: string): Promise<void> {
    if (app) {
      await mockSaveDialog(app, target, 'mol')
      await app.evaluate(({ Menu, BrowserWindow }) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById('save-as')
        const window = BrowserWindow.getAllWindows()[0]
        if (!item || !window) throw new Error('save-as 菜单不可用')
        item.click(item, window, {})
      })
      return
    }
    await page.locator('.menu-hamburger').click()
    await page.locator('.menu-primary').getByRole('button', { name: 'File', exact: false }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: 'Save as', exact: false }).click()
    const dialog = page.getByRole('dialog', { name: 'Save file' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('label').nth(0)).toContainText('File name')
    await expect(dialog.locator('label').nth(1)).toContainText('File type')
    await expect(dialog.locator('input[name="filename"]')).toHaveValue('Untitled.mold')
    await expect(dialog.locator('option').first()).toHaveText('MolDesign document (.mold)')
    await page.screenshot({ path: test.info().outputPath('en-web-save-dialog.png') })
    await dialog.locator('select').selectOption({ index: 1 })
    await dialog.getByRole('button', { name: 'Download', exact: true }).click()
  }

  await saveAsMold(originalTarget)
  const lossy = page.getByTestId('confirm-dialog')
  await expect(lossy).toBeVisible()
  await expect(lossy).toContainText('Export as MOL V3000')
  await expect(lossy).toContainText('Text ×1')
  await page.screenshot({ path: test.info().outputPath('en-lossy-confirm.png') })
  await expect(page.getByTestId('confirm-accept')).toHaveText('Continue export')
  await expect(page.getByTestId('confirm-cancel')).toHaveText('Cancel')

  await page.getByTestId('confirm-cancel').click()
  await expect(lossy).toHaveCount(0)
  await expect(page).toHaveTitle(/^\*Untitled - 分子设计（MolDesign）$/)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  expect(await readFile(originalTarget, 'utf8')).toBe('original-bytes')
  if (!app) {
    await page.waitForTimeout(500)
    expect(downloads).toHaveLength(0)
  }

  const confirmedTarget = test.info().outputPath('lossy-confirmed.mol')
  await saveAsMold(confirmedTarget)
  await expect(lossy).toBeVisible()
  await page.getByTestId('confirm-accept').click()
  if (app) {
    await expect.poll(() => readFile(confirmedTarget, 'utf8').catch(() => '')).toContain('V3000')
  } else {
    await expect.poll(() => downloads.length).toBe(1)
    await downloads[0].saveAs(confirmedTarget)
    await expect.poll(() => readFile(confirmedTarget, 'utf8')).toContain('V3000')
    expect(downloads).toHaveLength(1)
  }
  expect(await readFile(originalTarget, 'utf8')).toBe('original-bytes')
})
