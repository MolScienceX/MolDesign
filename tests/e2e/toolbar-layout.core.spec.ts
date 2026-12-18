import { expect, test, type Page } from '@playwright/test'
import { DEFAULT_COMMAND_LAYOUT } from '../../shared/commandLayout'
import { closeApps, expectStructure, isBrowser, launchApp } from './helpers'

test.afterEach(closeApps)

// 顶栏图标不再带文字，名称靠 title 与可访问名保留；这里是默认布局每个图标的悬停名。
const HOVER_NAMES: Record<string, string> = {
  'file.import': '转化',
  'file.save': '保存（Ctrl+S）',
  'edit.undo': '撤销（Ctrl+Z）',
  'edit.redo': '重做（Ctrl+Y）',
  'edit.cut': '剪切（Ctrl+X）',
  'group.copy': '复制',
  'edit.paste': '粘贴（Ctrl+V）',
  'tools.styles': '样式',
  'structure.color': '颜色',
  'group.arrange': '排布',
  'structure.layout': '结构式美化',
  'structure.aromatize': '芳香化（Alt+A）',
  'structure.3d': '结构透视',
  'structure.check': '检查结构（Alt+S）',
  'group.nmr': 'NMR谱学预测',
  'structure.compute': '基本属性',
  'help.feedback': '反馈',
}
// 左栏每个工具按钮都注册了同名命令；下列入口与左、右、下栏里的工具是同一功能。
const PANEL_TOOL_COMMANDS = [
  'select:rectangle', 'eraser', 'bond.single', 'bond.double', 'bond.triple', 'bond.aromatic', 'bond.up', 'bond.down', 'bond.either',
  'bond.dative', 'bond.hydrogen', 'bond.bold', 'bond.singleDouble', 'bond.chain', 'template.benzene', 'template.cyclopentadiene',
  'template.cyclohexane', 'template.cyclopentane', 'template.cyclopropane', 'template.cyclobutane', 'template.cycloheptane',
  'template.cyclooctane', 'reaction.arrow', 'reaction.plus', 'bracket.square', 'reaction.chargePlus',
  'reaction.chargeMinus', 'reaction.enhancedStereo', 'reaction.rgroup', 'reaction.radical', 'reaction.line',
  'reaction.rectangle', 'reaction.ellipse', 'reaction.image',
]
const PANEL_FUNCTION_COMMANDS = ['tools.templates', 'edit.rotate', 'tools.periodic', 'view.zoomIn', 'view.zoomOut', 'view.zoomReset', 'view.zoomFit', 'view.grid']

const groupIds = (nodes: Node[]): string[] => [...nodes].map((node) => (node as HTMLElement).dataset.toolbarGroup).filter((id): id is string => Boolean(id))
const pinnedOrder = (page: Page) => page.locator('.command-pinned > [data-toolbar-group]').evaluateAll(groupIds)
const collapsedIds = (page: Page) => page.locator('.command-pinned > .toolbar-collapsed').evaluateAll(groupIds)
const trigger = (page: Page, id: string) => page.locator(`.command-pinned [data-toolbar-trigger="${id}"]`)
const moreList = (page: Page) => page.locator('.more-commands')
const contextMenu = (page: Page) => page.getByTestId('toolbar-context-menu')
const documentTabs = (page: Page) => page.locator('[data-testid^="document-tab-"]')

async function resize(page: Page, app: Awaited<ReturnType<typeof launchApp>>['app'], width: number, height = 900): Promise<void> {
  if (app) await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size.width, size.height), { width, height })
  else await page.setViewportSize({ width, height })
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
}

async function removeByContextMenu(page: Page, id: string): Promise<void> {
  await trigger(page, id).click({ button: 'right' })
  await contextMenu(page).getByRole('menuitem', { name: '从导航栏移除', exact: true }).click()
  await expect(page.locator(`[data-toolbar-group="${id}"]`)).toHaveCount(0)
}

/** 读出顶栏当前每个固定项包含的命令 ID；带下拉的项展开后读取。 */
async function groupMembers(page: Page): Promise<Record<string, string[]>> {
  const members: Record<string, string[]> = {}
  for (const button of await page.locator('.command-pinned > [data-toolbar-group]:not(.toolbar-collapsed) > button').all()) {
    const group = (await button.getAttribute('data-toolbar-trigger'))!
    if ((await button.getAttribute('aria-haspopup')) === 'menu') {
      await button.click({ delay: 550 })
      members[group] = await page.locator('.command-pinned .toolbar-dropdown [data-command-id]').evaluateAll((nodes) => [...nodes].map((node) => (node as HTMLElement).dataset.commandId).filter((id): id is string => Boolean(id)))
      await page.keyboard.press('Escape')
    } else members[group] = [group]
  }
  return members
}

/** 图稿的实际状态：KET 全文、原子数、键数和选区。 */
const drawing = (page: Page) => page.evaluate(async () => ({
  ket: await window.ketcher!.getKet(),
  atoms: window.ketcher!.editor.struct().atoms.size,
  bonds: window.ketcher!.editor.struct().bonds.size,
  selection: window.ketcher!.editor.selection(),
}))
/** 等两帧再读，避免读到还没落地的更新。 */
async function settledDrawing(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  return drawing(page)
}
/** 画布内按比例取的点。 */
async function canvasPoint(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  return { x: box.x + box.width * fx, y: box.y + box.height * fy }
}
/** 在画布上点一下；给出终点时按下并拖过去。 */
async function stroke(page: Page, from: { x: number; y: number }, to?: { x: number; y: number }): Promise<void> {
  if (!to) {
    await page.mouse.click(from.x, from.y)
    return
  }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await page.mouse.up()
}

test('宽窗顶栏两端保留「菜单」「更多功能」，中间只显示图标并保留悬停名', async () => {
  const { page } = await launchApp()
  expect((await page.locator('.menu-hamburger').innerText()).replace(/\s+/g, ' ').trim()).toBe('≡ 菜单')
  await expect(page.getByTestId('mold-overflow')).toHaveAccessibleName('更多功能')
  // F-027：左上菜单与左栏交界不再留一条错位的竖线。
  expect(await page.locator('.full-menu').evaluate((node) => getComputedStyle(node).borderRightWidth)).toBe('0px')
  await expect(page.locator('.command-pinned .toolbar-button-label')).toHaveCount(0)
  const separators = page.locator('.command-pinned > .toolbar-command + .toolbar-command')
  expect(await separators.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node, '::before').content)))
    .toEqual(DEFAULT_COMMAND_LAYOUT.slice(1).map(() => 'none'))
  expect(await pinnedOrder(page)).toEqual(DEFAULT_COMMAND_LAYOUT)
  for (const [id, name] of Object.entries(HOVER_NAMES)) {
    const expectedName = id === 'group.copy' && isBrowser() ? '复制（Ctrl+C）' : name
    const button = trigger(page, id)
    await button.hover()
    await expect(button).toHaveAttribute('title', expectedName)
    await expect(button).toHaveAccessibleName(expectedName)
    // 图标按钮里只剩下拉箭头
    expect((await button.innerText()).trim()).toMatch(/^▾?$/)
  }
  await page.locator('.shell-menu-row').screenshot({ path: test.info().outputPath(`toolbar-${test.info().project.name}-1440.png`) })
})

test('右键常用图标后按 Esc 或点空白只关闭菜单，布局、焦点与图稿不变', async () => {
  const { page } = await launchApp()
  const feedback = trigger(page, 'help.feedback')
  const ket = await page.evaluate(() => window.ketcher!.getKet())
  const order = await pinnedOrder(page)

  await feedback.click({ button: 'right' })
  await expect(contextMenu(page)).toBeVisible()
  await expect(contextMenu(page).getByRole('menuitem')).toHaveText(['从导航栏移除'])
  const box = (await contextMenu(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
  await page.screenshot({ path: test.info().outputPath(`context-menu-${test.info().project.name}.png`), clip: { x: 0, y: 0, width: await page.evaluate(() => window.innerWidth), height: 160 } })
  expect(await pinnedOrder(page)).toEqual(order)
  await page.keyboard.press('Escape')
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(feedback).toBeFocused()
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ket)

  // 键盘也能打开同一个菜单；点空白只关闭菜单
  await feedback.focus()
  await page.keyboard.press('Shift+F10')
  await expect(contextMenu(page)).toBeVisible()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.mouse.click(canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.12)
  await expect(contextMenu(page)).toHaveCount(0)
  expect(await pinnedOrder(page)).toEqual(order)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ket)
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)
})

test('O 工具下点画布取消右键菜单只关闭菜单，下一次点击才绘制', async () => {
  const { page } = await launchApp()
  const feedback = trigger(page, 'help.feedback')
  await page.locator('.right-element-panel').getByTestId('mold-atom-O').click()
  const first = await canvasPoint(page, 0.3, 0.3)
  const blank = await canvasPoint(page, 0.6, 0.6)
  await stroke(page, first)
  await expectStructure(page, 1, 0)
  const before = await drawing(page)
  const order = await pinnedOrder(page)

  // 菜单打开期间右键另一个图标只是换目标
  await feedback.click({ button: 'right' })
  await expect(contextMenu(page)).toHaveAttribute('aria-label', '反馈')
  await trigger(page, 'structure.compute').click({ button: 'right' })
  await expect(contextMenu(page)).toHaveAttribute('aria-label', '基本属性')

  // 这一下只关闭菜单：原子数仍是 1，KET 和选区都没变
  await stroke(page, blank)
  await expect(contextMenu(page)).toHaveCount(0)
  const cancelled = await settledDrawing(page)
  expect(cancelled.atoms).toBe(1)
  expect(cancelled).toEqual(before)
  expect(await pinnedOrder(page)).toEqual(order)
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)

  // 取消手势不留下拦截，下一次点击正常落笔
  await stroke(page, blank)
  await expectStructure(page, 2, 0)

  // 左键点图标本身也只取消，不执行反馈命令；下一次点击才打开
  const two = await drawing(page)
  await feedback.click({ button: 'right' })
  await feedback.click()
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)
  expect(await settledDrawing(page)).toEqual(two)
  await feedback.click()
  await expect(page.getByTestId('feedback-popover')).toBeVisible()
  await page.keyboard.press('Escape')

  // 左键点「菜单」同样只取消，完整菜单要到下一次点击才打开
  await feedback.click({ button: 'right' })
  const menuButton = page.getByRole('button', { name: '≡ 菜单' })
  await menuButton.click()
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(page.locator('.full-menu-popup')).toHaveCount(0)
  await menuButton.click()
  await expect(page.locator('.full-menu-popup')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await drawing(page)).toEqual(two)
})

test('O 工具下 Esc、移除和加回都不落原子，下一次点击才绘制', async () => {
  const { page } = await launchApp()
  const feedback = trigger(page, 'help.feedback')
  await page.locator('.right-element-panel').getByTestId('mold-atom-O').click()
  const first = await canvasPoint(page, 0.3, 0.3)
  const blank = await canvasPoint(page, 0.6, 0.6)
  await stroke(page, first)
  await expectStructure(page, 1, 0)
  const before = await drawing(page)

  await feedback.click({ button: 'right' })
  await page.keyboard.press('Escape')
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(feedback).toBeFocused()
  expect(await drawing(page)).toEqual(before)
  expect(await pinnedOrder(page)).toEqual(DEFAULT_COMMAND_LAYOUT)

  await removeByContextMenu(page, 'help.feedback')
  await expect(page.getByTestId('mold-overflow')).toBeFocused()
  expect(await drawing(page)).toEqual(before)
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)

  await page.getByTestId('mold-overflow').click()
  await moreList(page).getByRole('button', { name: '固定到常用：反馈', exact: true }).click()
  expect(await pinnedOrder(page)).toEqual(DEFAULT_COMMAND_LAYOUT)
  expect(await drawing(page)).toEqual(before)
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)

  await stroke(page, blank)
  await expectStructure(page, 2, 0)
})

test('单键工具下点或拖动画布取消右键菜单都不画键，下一次落笔才画', async () => {
  const { page } = await launchApp()
  const feedback = trigger(page, 'help.feedback')
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const start = await canvasPoint(page, 0.3, 0.3)
  const blank = await canvasPoint(page, 0.6, 0.6)
  const far = { x: blank.x + 120, y: blank.y }
  await stroke(page, start, { x: start.x + 120, y: start.y })
  await expectStructure(page, 2, 1)
  const before = await drawing(page)

  await feedback.click({ button: 'right' })
  await stroke(page, blank)
  await expect(contextMenu(page)).toHaveCount(0)
  const clicked = await settledDrawing(page)
  expect(clicked.atoms).toBe(2)
  expect(clicked).toEqual(before)

  await feedback.click({ button: 'right' })
  await stroke(page, blank, far)
  await expect(contextMenu(page)).toHaveCount(0)
  const dragged = await settledDrawing(page)
  expect(dragged.bonds).toBe(1)
  expect(dragged).toEqual(before)

  await stroke(page, blank, far)
  await expectStructure(page, 4, 2)
})

test('已有选区时点画布取消右键菜单不清空选区，下一次点击才取消选择', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await page.locator('[data-ketcher-editor]:visible [data-atom-id="1"]').click()
  const before = await drawing(page)
  expect(before.selection?.atoms).toEqual([1])

  const blank = await canvasPoint(page, 0.6, 0.6)

  // 右键画布只取消：不弹出画布自己的右键菜单，选区不变
  await trigger(page, 'help.feedback').click({ button: 'right' })
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  expect(await settledDrawing(page)).toEqual(before)

  // 左键画布同样只取消
  await trigger(page, 'help.feedback').click({ button: 'right' })
  await stroke(page, blank)
  await expect(contextMenu(page)).toHaveCount(0)
  const cancelled = await settledDrawing(page)
  expect(cancelled.selection?.atoms).toEqual([1])
  expect(cancelled).toEqual(before)

  // 下一次独立的操作照常执行：左键空白取消选择，右键空白弹出画布菜单
  await stroke(page, blank)
  await expect.poll(async () => (await drawing(page)).selection).toBe(null)
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
})

test('文本工具下点画布取消右键菜单不打开文本编辑框，下一次点击才打开', async () => {
  const { page } = await launchApp()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const blank = await canvasPoint(page, 0.6, 0.6)
  const before = await drawing(page)
  await trigger(page, 'help.feedback').click({ button: 'right' })
  await stroke(page, blank)
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(page.locator('.inline-text-editor')).toHaveCount(0)
  expect(await settledDrawing(page)).toEqual(before)

  await stroke(page, blank)
  await expect(page.locator('.inline-text-editor')).toHaveCount(1)
})

test('右键选择从导航栏移除只去掉该图标，命令仍可从更多功能和完整菜单使用', async () => {
  const { page } = await launchApp()
  // 点外部即可收起菜单，布局不动（F-035）。
  await trigger(page, 'help.feedback').click({ button: 'right' })
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 400, y: 300 } })
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(trigger(page, 'help.feedback')).toBeVisible()
  await removeByContextMenu(page, 'help.feedback')
  expect(await pinnedOrder(page)).toEqual(DEFAULT_COMMAND_LAYOUT.filter((id) => id !== 'help.feedback'))
  await expect(page.getByTestId('mold-overflow')).toBeFocused()
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)

  await page.getByTestId('mold-overflow').click()
  await expect(moreList(page).locator('[data-command-id="help.feedback"]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^帮助/ }).click()
  await expect(page.locator('.menu-command-list').getByRole('button', { name: '反馈', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('从更多功能把移除的常用图标加回后可正常使用，加回过程不执行命令', async () => {
  const { page } = await launchApp()
  await removeByContextMenu(page, 'help.feedback')
  await page.getByTestId('mold-overflow').click()
  await moreList(page).getByRole('button', { name: '固定到常用：反馈', exact: true }).click()
  const feedback = trigger(page, 'help.feedback')
  await expect(feedback).toBeVisible()
  expect(await pinnedOrder(page)).toEqual(DEFAULT_COMMAND_LAYOUT)
  await expect(page.getByTestId('feedback-popover')).toHaveCount(0)
  await feedback.click()
  await expect(page.getByTestId('feedback-popover')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(feedback).toBeFocused()
})

test('移除图标后的布局在切换标签和重启后保留', async () => {
  const first = await launchApp()
  const { app } = first
  let { page } = first
  await removeByContextMenu(page, 'help.feedback')
  const removed = DEFAULT_COMMAND_LAYOUT.filter((id) => id !== 'help.feedback')

  await page.getByTestId('new-document-tab').click()
  await expect(documentTabs(page)).toHaveCount(2)
  expect(await pinnedOrder(page)).toEqual(removed)

  if (app) {
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) })
    await app.close()
    ;({ page } = await launchApp())
  } else await page.reload()
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  await expect.poll(() => pinnedOrder(page)).toEqual(removed)
})

test('更多功能平铺列出可用命令，不重复三栏已有功能和结构搜索', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-overflow').click()
  await expect(moreList(page).locator('h2, section')).toHaveCount(0)
  await expect(moreList(page).getByRole('button', { name: '恢复默认命令栏', exact: true })).toBeVisible()
  const ids = await moreList(page).locator('.menu-command[data-command-id]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.commandId).filter((id): id is string => Boolean(id)))
  expect(new Set(ids).size).toBe(ids.length)
  for (const id of [...PANEL_TOOL_COMMANDS, ...PANEL_FUNCTION_COMMANDS, 'structure.search', 'file.new', 'file.close']) expect(ids, id).not.toContain(id)
  // AC-015.3：图形排布不在常规列表，仍从结构菜单的排布子菜单使用；文字段落对齐保留。
  expect(ids.filter((id) => id.startsWith('arrange.')), 'arrange.*').toEqual([])
  for (const id of ['file.open', 'tools.settings', 'tools.shortcuts', 'tools.about', 'text.alignLeft']) expect(ids).toContain(id)
  await page.locator('.more-commands').screenshot({ path: test.info().outputPath(`more-list-${test.info().project.name}.png`) })
  await page.keyboard.press('Escape')

  // 模板库只保留左栏入口，且该入口仍能打开模板面板
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-search')).toBeVisible()
})

test('缩窄出现溢出时每个收起的顶栏命令在更多功能里各出现一次，放宽后回到原位', async () => {
  const { app, page } = await launchApp()
  const members = await groupMembers(page)
  await resize(page, app, 1024)
  // 图标化后默认布局在 1024 宽度放得下；固定更多命令直到实际出现收起项。
  let collapsed: string[] = []
  for (const name of ['打开', '清空最近文件', '关于 MolDesign', '快捷键一览', '全选', '清空画布', '水平翻转', '垂直翻转']) {
    await page.getByTestId('mold-overflow').click()
    await moreList(page).getByRole('button', { name: `固定到常用：${name}`, exact: true }).click()
    collapsed = await collapsedIds(page)
    if (collapsed.length) break
  }
  expect(collapsed.length).toBeGreaterThan(0)
  const layout = await pinnedOrder(page)
  await page.getByTestId('mold-overflow').click()
  // 临时收起的命令在列表里各出现一次；还在顶栏上的命令不在列表里重复
  for (const id of collapsed) await expect(moreList(page).locator(`[data-command-id="${id}"]`)).toHaveCount(1)
  for (const id of layout.filter((id) => !collapsed.includes(id)).flatMap((id) => members[id] ?? [id])) {
    await expect(moreList(page).locator(`[data-command-id="${id}"]`)).toHaveCount(0)
  }
  await page.keyboard.press('Escape')

  await resize(page, app, 1440)
  await expect(page.locator('.command-pinned > .toolbar-collapsed')).toHaveCount(0)
  expect(await pinnedOrder(page)).toEqual(layout)
  await page.getByTestId('mold-overflow').click()
  for (const id of collapsed) await expect(moreList(page).locator(`[data-command-id="${id}"]`)).toHaveCount(0)
})

test('键盘固定、移位、取消固定和刷新恢复默认均保留布局语义', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-overflow').click()
  await expect(page.getByRole('button', { name: '搜索', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '固定到常用：设置', exact: true }).click()
  const pinned = page.locator('[data-toolbar-group="tools.settings"]')
  await expect(pinned).toBeVisible()
  await page.getByTestId('mold-overflow').click()
  await expect(moreList(page).locator('[data-command-id="tools.settings"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const order = () => pinnedOrder(page)
  const before = await order()
  await pinned.getByRole('button').focus()
  await page.keyboard.press('Alt+ArrowLeft')
  const moved = await order()
  expect(moved.indexOf('tools.settings')).toBe(before.indexOf('tools.settings') - 1)
  await pinned.getByRole('button').focus()
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toHaveCount(0)

  await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: '固定到常用：设置', exact: true }).click()
  await page.reload()
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toBeVisible()
  await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: '恢复默认命令栏', exact: true }).click()
  expect(await order()).toEqual(DEFAULT_COMMAND_LAYOUT)
})

test('从更多功能拖入固定区只改变布局，不执行文档命令', async () => {
  const { page } = await launchApp()
  const before = await page.evaluate(() => window.ketcher!.getKet())
  const target = page.locator('[data-toolbar-group="structure.layout"]')
  // 拖到自身时顺序保持不变；落点按图标按钮的实际宽度取，图标化后按钮只有 36 px 宽。
  const box = (await target.boundingBox())!
  await target.dragTo(target, { sourcePosition: { x: box.width * 0.25, y: box.height / 2 }, targetPosition: { x: box.width * 0.75, y: box.height / 2 } })
  expect(await pinnedOrder(page)).toEqual(DEFAULT_COMMAND_LAYOUT)
  await page.getByTestId('mold-overflow').click()
  const source = page.locator('.more-command-row').filter({ has: page.locator('[data-command-id="tools.settings"]') })
  await source.dragTo(target)
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toBeVisible()
  const pinned = await pinnedOrder(page)
  expect(pinned.indexOf('tools.settings')).toBe(pinned.indexOf('structure.layout') - 1)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
})

test('更多功能里的字体与排列一次点击弹出整条横框，只打开不执行格式', async () => {
  const { page } = await launchApp()
  await expect(page.getByTestId('text-format-toolbar')).toHaveCount(0)
  const before = await drawing(page)
  await page.getByTestId('mold-overflow').click()
  await moreList(page).locator('[data-command-id="text.format"]').click()
  const toolbar = page.getByTestId('text-format-toolbar')
  await expect(toolbar).toBeVisible()
  await expect(toolbar).toHaveAttribute('data-variant', 'float')
  // 一条横框里的完整控件：字体、字号、粗斜体、上下标、符号和四种段落对齐。
  await expect(toolbar.getByRole('combobox', { name: '字体', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('spinbutton', { name: '字号', exact: true })).toBeVisible()
  for (const name of ['加粗', '斜体', '下划线', '下标', '上标', '符号', '左对齐', '居中', '右对齐', '两端对齐']) {
    await expect(toolbar.getByRole('button', { name, exact: true })).toHaveCount(1)
  }
  // 打开横框不执行任何格式命令，也不改图稿。
  expect(await drawing(page)).toEqual(before)
  await page.screenshot({ path: test.info().outputPath(`text-format-open-${test.info().project.name}.png`) })
  await toolbar.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(toolbar).toHaveCount(0)
  expect(await drawing(page)).toEqual(before)
})

test('点加号把整条横框固定到顶栏，宽窗直接改名加粗，重启与移除后仍可再加回', async () => {
  const { page } = await launchApp()
  const canvasNow = () => page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const before = await drawing(page)
  await page.getByTestId('mold-overflow').click()
  await moreList(page).getByRole('button', { name: '固定到常用：字体与排列', exact: true }).click()
  const pinned = page.locator('.command-pinned [data-toolbar-group="text.format"]')
  await expect(pinned).toHaveCount(1)
  const inline = pinned.getByTestId('text-format-toolbar')
  await expect(inline).toHaveAttribute('data-variant', 'inline')
  // 固定本身只改布局，不加粗也不改图稿。
  expect(await drawing(page)).toEqual(before)
  await expect(inline.getByRole('combobox', { name: '字体', exact: true })).toBeVisible()
  await expect(inline.getByRole('spinbutton', { name: '字号', exact: true })).toBeVisible()
  await expect(inline.getByRole('button', { name: '斜体', exact: true })).toBeVisible()
  await expect(inline.getByRole('button', { name: '两端对齐', exact: true })).toBeVisible()
  await page.getByTestId('mold-overflow').click()
  await expect(moreList(page)).toBeVisible()
  await expect(moreList(page).locator('[data-command-id^="text."]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // 重启后仍在顶栏，可直接操作（此时图稿仍是空白稿，刷新不触发恢复提示）。
  await page.reload()
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  const afterReload = page.locator('.command-pinned [data-toolbar-group="text.format"]')
  await expect(afterReload.getByTestId('text-format-toolbar')).toHaveAttribute('data-variant', 'inline')
  await expect(afterReload.getByRole('combobox', { name: '字体', exact: true })).toBeVisible()

  // 宽窗顶栏直接操作：选中一段文字后点顶栏的粗体，不需要再点图标展开。
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvasNow().click({ position: { x: 320, y: 230 } })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill('标题')
  await editor.press('Enter')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().click()
  await afterReload.getByRole('button', { name: '加粗', exact: true }).click()
  await expect(editor.locator('b, strong')).toHaveText('标题')
  await editor.press('Enter')
  await page.screenshot({ path: test.info().outputPath(`text-format-pinned-${test.info().project.name}.png`) })

  // 右键只有「从导航栏移除」，点外部收起；移除后可从更多功能再加回。
  await afterReload.click({ button: 'right', position: { x: 3, y: 3 } })
  await expect(contextMenu(page).getByRole('menuitem')).toHaveText(['从导航栏移除'])
  await canvasNow().click({ position: { x: 400, y: 300 } })
  await expect(contextMenu(page)).toHaveCount(0)
  await expect(afterReload).toHaveCount(1)
  await afterReload.click({ button: 'right', position: { x: 3, y: 3 } })
  await contextMenu(page).getByRole('menuitem', { name: '从导航栏移除', exact: true }).click()
  await expect(page.locator('.command-pinned [data-toolbar-group="text.format"]')).toHaveCount(0)
  await page.getByTestId('mold-overflow').click()
  await expect(moreList(page).locator('[data-command-id="text.format"]')).toHaveCount(1)
  await expect(moreList(page).locator('[data-command-id="text.alignLeft"]')).toHaveCount(1)
  await expect(moreList(page).getByRole('button', { name: '固定到常用：字体与排列', exact: true })).toHaveCount(1)
  await moreList(page).locator('[data-command-id="text.format"]').click()
  await expect(page.getByTestId('text-format-toolbar')).toHaveAttribute('data-variant', 'float')
})

test('更多功能常规列表排除标签页与图形排布，文件与结构入口仍可用', async () => {
  const { app, page } = await launchApp()
  if (app) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1520, 900))
  else await page.setViewportSize({ width: 1520, height: 900 })
  await page.getByTestId('mold-overflow').click()
  const ids = await moreList(page).locator('.menu-command[data-command-id]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.commandId).filter((id): id is string => Boolean(id)))
  // AC-015.3：打开／关闭标签页与图形排布不进常规列表。
  expect(ids, '新建').not.toContain('file.new')
  expect(ids, '关闭标签页').not.toContain('file.close')
  expect(ids.filter((id) => id.startsWith('arrange.')), '排布').toEqual([])
  await page.keyboard.press('Escape')

  const openGroup = async (name: RegExp) => {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name }).click()
  }
  await openGroup(/^文件/)
  const file = page.locator('.menu-command-list')
  await expect(file.locator('[data-command-id="file.new"]')).toBeVisible()
  await expect(file.locator('[data-command-id="file.close"]')).toBeVisible()
  await file.locator('[data-command-id="file.new"]').click()
  await expect(page.locator('[data-testid^="document-tab-"]')).toHaveCount(2)
  await openGroup(/^文件/)
  await page.locator('.menu-command-list [data-command-id="file.close"]').click()
  await expect(page.locator('[data-testid^="document-tab-"]')).toHaveCount(1)

  await openGroup(/^结构/)
  await page.locator('.menu-command-list').getByRole('button', { name: /^排布/ }).click()
  await expect(page.locator('.menu-command-list [data-command-id^="arrange."]')).toHaveCount(8)
  await page.keyboard.press('Escape')

  await openGroup(/^文本/)
  for (const id of ['text.alignLeft', 'text.alignCenter', 'text.alignRight', 'text.alignJustify']) {
    await expect(page.locator(`.menu-command-list [data-command-id="${id}"]`), id).toBeAttached()
  }
})
