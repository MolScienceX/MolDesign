import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { closeApps, expectStructure, isBrowser, launchApp, waitForTabEditor, closeTab } from './helpers'

test.afterEach(closeApps)

async function resize(page: Page, app: Awaited<ReturnType<typeof launchApp>>['app'], width: number, height: number): Promise<void> {
  if (!app) {
    await page.setViewportSize({ width, height })
    return
  }
  await app.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.setSize(size.width, size.height)
  }, { width, height })
  await page.waitForTimeout(400)
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
  await expect(page.getByRole('dialog', { name: '样式设计', exact: true })).toBeVisible()
}

test('键长可改为 39、40、41 px，并分别验证预览、画布和保存重开', async () => {
  const { app, page } = await launchApp()
  const canvasScale = () => page.evaluate(() => window.ketcher!.editor.render.options.microModeScale)
  const a = page.getByRole('tab').first()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await expectStructure(page, 2, 1)
  await page.getByTestId('new-document-tab').click()
  const b = page.getByRole('tab').nth(1)
  await waitForTabEditor(page, b)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  const scaleB = await canvasScale()
  await a.locator('.document-tab-name').click()
  await waitForTabEditor(page, a)
  const initialScale = await canvasScale()

  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: '样式设计' })
  const length = dialog.getByRole('spinbutton', { name: '键长', exact: true })
  const unit = dialog.getByRole('combobox', { name: '键长单位' })
  const preview = dialog.getByTestId('style-preview-canvas').locator('svg')
  const previewPaths = () => preview.locator('path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d')))
  const apply = dialog.getByTestId('apply-settings')
  await expect(unit).toHaveValue('pt')
  await unit.selectOption('px')
  await expect(length).toHaveValue('14.4')
  await expect(preview).toBeVisible()
  let previousPreview = await previewPaths()
  for (const value of ['39', '40', '41']) {
    await length.press('Control+a')
    await length.press('Backspace')
    await expect(length).toHaveValue('')
    await expect(apply).toBeDisabled()
    await length.pressSequentially(value)
    await expect(length).toHaveValue(value)
    await expect(apply).toBeEnabled()
    await expect.poll(previewPaths).not.toEqual(previousPreview)
    previousPreview = await previewPaths()
  }
  await expect.poll(canvasScale).toBe(initialScale)
  for (const value of ['-1', '0.1', '1001']) {
    await length.fill(value)
    await expect(length).toHaveAttribute('aria-invalid', 'true')
    await expect(apply).toBeDisabled()
  }
  await length.fill('')
  await length.press('e')
  await expect(apply).toBeDisabled()
  await expect.poll(previewPaths).toEqual(previousPreview)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect.poll(canvasScale).toBe(initialScale)

  for (const pixels of [39, 40, 41]) {
    await openSettings(page)
    await unit.selectOption('px')
    await length.fill(String(pixels))
    await apply.click()
    await expect.poll(canvasScale).toBe(pixels)
  }

  await openSettings(page)
  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption('acs-1996')
  await dialog.getByRole('button', { name: '载入', exact: true }).click()
  await expect(unit).toHaveValue('pt')
  await length.fill('30.5')
  await expect(length).toHaveValue('30.5')
  await apply.click()
  await expect.poll(canvasScale).toBe(41)
  await expectStructure(page, 2, 1)
  await b.locator('.document-tab-name').click()
  await waitForTabEditor(page, b)
  await expectStructure(page, 3, 2)
  await expect.poll(canvasScale).toBe(scaleB)
  await a.locator('.document-tab-name').click()
  await waitForTabEditor(page, a)
  await expect.poll(canvasScale).toBe(41)

  const saved = test.info().outputPath('bond-length.mold')
  const fileCommand = async (name: RegExp) => {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
    await page.locator('.menu-command-list').getByRole('button', { name }).click()
  }
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.SaveDialogOptions
        const moldIndex = options.filters?.findIndex((filter) => filter.extensions.includes('mold')) ?? -1
        if (moldIndex < 0) throw new Error('保存缺少 .mold 格式')
        return { canceled: false, filePath, filterIndex: moldIndex + 1 }
      }
    }, saved)
    await fileCommand(/^保存(?:\s|$)/)
    await expect.poll(() => readFile(saved).then(() => true, () => false)).toBe(true)
  } else {
    const downloading = page.waitForEvent('download', { timeout: 15_000 })
    await fileCommand(/^保存(?:\s|$)/)
    const saveDialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(saveDialog.getByRole('option', { name: /分子设计文档/ })).toHaveCount(1)
    await saveDialog.locator('input[name="filename"]').fill('bond-length.mold')
    await saveDialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(saved)
  }
  expect(parseMoldContainer(await readFile(saved)).style).toMatchObject({ bondLength: 30.5, bondLengthUnit: 'pt' })
  await closeTab(page, a)
  await expect(page.getByRole('tab')).toHaveCount(1)
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))

  const openFile = async (file: string) => {
    if (app) {
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
      }, file)
      await fileCommand(/^打开(?:\s|$)/)
    } else {
      const choosing = page.waitForEvent('filechooser', { timeout: 15_000 })
      await fileCommand(/^打开(?:\s|$)/)
      await (await choosing).setFiles(file)
    }
    await expect(page).toHaveTitle(new RegExp(path.basename(file).replace('.', '\\.')))
  }
  await openFile(saved)
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  await expect.poll(canvasScale).toBe(41)
  await expectStructure(page, 2, 1)
  await openSettings(page)
  await expect(length).toHaveValue('30.5')
  await expect(unit).toHaveValue('pt')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()

  const priorTabs = await page.getByRole('tab').count()
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(priorTabs))
  await openFile(path.resolve('tests/fixtures/legacy-ket.mold'))
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  const legacyScale = await canvasScale()
  expect(legacyScale).toBe(40)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBeGreaterThan(0)
  await openSettings(page)
  await expect(length).toHaveValue(String(legacyScale))
})

test('样式设计弹窗在两档宽度下标签不竖排、无横向溢出', async () => {
  const { app, page } = await launchApp()
  for (const width of [1440, 1024]) {
    await resize(page, app, width, 700)
    await openSettings(page)
    const metrics = await page.evaluate(() => {
      const form = document.querySelector('.settings-form') as HTMLElement
      const labels = [...document.querySelectorAll('.settings-form label')] as HTMLElement[]
      const probe = document.createElement('span')
      probe.style.position = 'absolute'
      probe.style.visibility = 'hidden'
      probe.textContent = '键'
      form.append(probe)
      const lineHeight = probe.getBoundingClientRect().height
      probe.remove()
      return {
        overflow: form.scrollWidth - form.clientWidth,
        heights: labels.map((label) => Math.round(label.getBoundingClientRect().height)),
        lineHeight,
      }
    })
    await test.info().attach(`settings-layout-${width}`, {
      body: JSON.stringify(metrics),
      contentType: 'application/json',
    })
    expect(metrics.overflow).toBeLessThanOrEqual(0)
    expect(Math.max(...metrics.heights)).toBeLessThanOrEqual(Math.max(34, Math.round(metrics.lineHeight) * 2))
    await page.getByRole('dialog', { name: '样式设计' }).getByRole('button', { name: '关闭' }).click()
    await expect(page.getByRole('dialog', { name: '样式设计' })).toHaveCount(0)
  }
})

test('1024 宽度下命令栏溢出项收进「更多功能」且可达', async () => {
  const { app, page } = await launchApp()
  await resize(page, app, 1024, 700)
  await expect(page.getByTestId('mold-overflow')).toBeVisible()
  await expect(page.locator('.command-pinned > .toolbar-collapsed')).toHaveCount(0)
  // 图标化后默认布局在 1024 宽度放得下。固定更多命令直到实际出现收起项；最后固定的命令一定被收起。
  // 「新建／关闭标签页」按 AC-015.3 不进更多功能常规列表，这里用「下一个标签」作为末项。
  for (const name of ['打开', '清空最近文件', '关于 MolDesign', '快捷键一览', '全选', '清空画布', '水平翻转', '垂直翻转', '下一个标签']) {
    await page.getByTestId('mold-overflow').click()
    await page.locator('.more-commands').getByRole('button', { name: `固定到常用：${name}`, exact: true }).click()
  }
  await expect(page.locator('[data-toolbar-group="window.next"]')).toHaveClass(/toolbar-collapsed/)
  await page.getByTestId('mold-overflow').click()
  const dropdown = page.locator('.command-overflow .toolbar-dropdown')
  await expect(dropdown).toBeVisible()
  await dropdown.locator('[data-command-id="window.next"]').click()
  await expect(dropdown).toHaveCount(0)
  await expect(page.locator('[data-testid^="document-tab-"]')).toHaveCount(1)
})

test('1440 宽度下「更多功能」常驻且 NMR 双核种分组可达', async () => {
  const { app, page } = await launchApp()
  await resize(page, app, 1440, 900)
  await expect(page.getByTestId('mold-overflow')).toBeVisible()
  await page.getByRole('button', { name: 'NMR谱学预测', exact: true }).click({ delay: 550 })
  await expect(page.getByRole('button', { name: '¹H 预测', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '¹³C 预测', exact: true })).toBeVisible()
})

test('空画布不再显示中央引导，首笔与撤销回空白都不出现', async () => {
  const { page } = await launchApp()

  // 1. 全新空白画布：中央三句引导均不出现。
  await expect(page.getByTestId('canvas-empty-guide')).toHaveCount(0)
  await expect(page.getByText('从左侧选工具开始绘制')).toHaveCount(0)
  await expect(page.getByText('用「转化」粘贴 SMILES / InChI')).toHaveCount(0)
  await expect(page.getByText('右键查看更多功能')).toHaveCount(0)

  // 2. 点单键后在原引导位置落笔，必须得到一根键。
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'bond.single')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  const x = bounds.x + bounds.width * 0.5
  const y = bounds.y + bounds.height * 0.5
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 70, y, { steps: 5 })
  await page.mouse.up()
  await expectStructure(page, 2, 1)
  await expect(page.getByTestId('canvas-empty-guide')).toHaveCount(0)

  // 3. 新建标签与从有内容标签切回来时也不出现引导。
  await page.getByTestId('new-document-tab').click()
  await expect(page.getByTestId('canvas-empty-guide')).toHaveCount(0)
  await page.locator('.document-tab-name').first().click()
  await expectStructure(page, 2, 1)
  await expect(page.getByTestId('canvas-empty-guide')).toHaveCount(0)

  // 4. 画一笔后撤销回空白，引导仍不出现。
  await page.keyboard.press('Control+z')
  await expectStructure(page, 0, 0)
  await expect(page.getByTestId('canvas-empty-guide')).toHaveCount(0)
})

test('命令栏保持紧凑单行且没有横向外溢', async () => {
  const { page } = await launchApp()
  await page.screenshot({ path: test.info().outputPath(`toolbar-${test.info().project.name}-1440.png`) })
  const metrics = await page.evaluate(() => {
    const row = document.querySelector('.shell-menu-row')!
    const bar = document.querySelector('.command-zones')!
    return {
      height: row.getBoundingClientRect().height,
      buttonTops: [...bar.querySelectorAll<HTMLElement>('.toolbar-command:not(.toolbar-collapsed) > button')]
        .filter((button) => button.getBoundingClientRect().width > 0)
        .map((button) => Math.round(button.getBoundingClientRect().top)),
      overflow: bar.scrollWidth - bar.clientWidth,
      separators: [...document.querySelectorAll('.command-pinned > .toolbar-command + .toolbar-command')]
        .map((element) => getComputedStyle(element, '::before').content),
    }
  })
  expect(metrics.height).toBeLessThanOrEqual(64)
  expect(Math.max(...metrics.buttonTops) - Math.min(...metrics.buttonTops)).toBeLessThanOrEqual(2)
  expect(metrics.overflow).toBeLessThanOrEqual(0)
  // 顶栏图标之间不再画短竖线
  expect(metrics.separators.every((content) => content === 'none')).toBe(true)
  expect(isBrowser()).toBeDefined()
})

interface CellRect {
  left: number
  top: number
  right: number
  bottom: number
}

interface ElementCellMetrics {
  label: string
  button: CellRect
  symbol: CellRect
  number: CellRect
}

const ELEMENT_CELL_TOLERANCE = 0.5

/** 每格必须“符号在上、序数在下”，两者水平居中且完整落在本格边界内。 */
function expectElementCellLayout(metrics: ElementCellMetrics): void {
  const name = metrics.label
  const buttonCenter = (metrics.button.left + metrics.button.right) / 2
  expect(metrics.number.top, `${name} 的原子序数应在元素符号下方`).toBeGreaterThanOrEqual(metrics.symbol.bottom - ELEMENT_CELL_TOLERANCE)
  for (const [part, partName] of [[metrics.symbol, '符号'], [metrics.number, '序数']] as const) {
    const offset = (part.left + part.right) / 2 - buttonCenter
    expect(Math.abs(offset), `${name} 的${partName}水平中心偏离格子中心 ${offset.toFixed(2)} CSS px`).toBeLessThanOrEqual(ELEMENT_CELL_TOLERANCE)
    expect(part.left, `${name} 的${partName}越过格子左边`).toBeGreaterThanOrEqual(metrics.button.left - ELEMENT_CELL_TOLERANCE)
    expect(part.right, `${name} 的${partName}越过格子右边`).toBeLessThanOrEqual(metrics.button.right + ELEMENT_CELL_TOLERANCE)
    expect(part.top, `${name} 的${partName}越过格子上边`).toBeGreaterThanOrEqual(metrics.button.top - ELEMENT_CELL_TOLERANCE)
    expect(part.bottom, `${name} 的${partName}越过格子下边`).toBeLessThanOrEqual(metrics.button.bottom + ELEMENT_CELL_TOLERANCE)
  }
}

async function elementCellMetrics(cell: Locator, label: string): Promise<ElementCellMetrics> {
  const metrics = await cell.evaluate((node) => {
    const read = (element: Element): CellRect => {
      const box = element.getBoundingClientRect()
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    }
    const symbol = node.querySelector('span')
    const number = node.querySelector('small')
    if (!symbol || !number) throw new Error('元素格缺少符号或原子序数')
    return { button: read(node), symbol: read(symbol), number: read(number) }
  })
  return { label, ...metrics }
}

async function openPeriodicTable(page: Page): Promise<Locator> {
  await page.getByTestId('mold-period-table').click()
  const picker = page.getByTestId('period-picker')
  await expect(picker).toBeVisible()
  return picker
}

test('周期表每格符号在上、序数在下，且都留在本格内', async () => {
  const { page } = await launchApp()
  const picker = await openPeriodicTable(page)
  const devicePixelRatio = await page.evaluate(() => window.devicePixelRatio)
  console.log(`B7-05B devicePixelRatio=${devicePixelRatio}`)
  await picker.screenshot({ path: test.info().outputPath('period-picker.png') })

  // 普通格、底部格、三位序数各取样本。
  for (const label of ['H', 'O', 'Ce', 'Th', 'Fm', 'Lr', 'Rf', 'Og']) {
    const cell = picker.getByTestId(`period-element-${label}`)
    await expect(cell).toBeVisible()
    expectElementCellLayout(await elementCellMetrics(cell, label))
  }

  // 底部两行共 28 格：镧系 58–71、锕系 90–103，其中 100–103 是三位序数。
  const bottom = picker.locator('.f-block-grid button')
  await expect(bottom).toHaveCount(28)
  for (let index = 0; index < 28; index += 1) {
    expectElementCellLayout(await elementCellMetrics(bottom.nth(index), `底部第 ${index + 1} 格`))
  }

  // 全表 118 格逐个核对，避免只检查抽样而漏掉同类的错位格。
  const all = picker.locator('.period-grid button, .f-block-grid button')
  await expect(all).toHaveCount(118)
  const metrics = await all.evaluateAll((nodes) => nodes.map((node) => {
    const read = (element: Element) => {
      const box = element.getBoundingClientRect()
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    }
    const symbol = node.querySelector('span')
    const number = node.querySelector('small')
    if (!symbol || !number) throw new Error('元素格缺少符号或原子序数')
    return {
      label: node.getAttribute('data-testid')?.replace('period-element-', '') ?? '',
      button: read(node),
      symbol: read(symbol),
      number: read(number),
    }
  }))
  for (const item of metrics) expectElementCellLayout(item)
})

test('周期表格子在悬停、按下和焦点状态仍按符号在上、序数在下显示', async () => {
  const { page } = await launchApp()
  const picker = await openPeriodicTable(page)
  const cerium = picker.getByTestId('period-element-Ce')

  await cerium.hover()
  expectElementCellLayout(await elementCellMetrics(cerium, 'Ce 悬停'))
  await expect(cerium.locator('small')).toBeVisible()

  const box = await cerium.boundingBox()
  if (!box) throw new Error('未找到 Ce 元素格')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  expectElementCellLayout(await elementCellMetrics(cerium, 'Ce 按下'))
  await expect(cerium.locator('small')).toBeVisible()
  await page.mouse.up()

  // 点击仍选中该元素并关闭弹出层，选中行为未受排版修改影响。
  await expect(picker).toHaveCount(0)

  await openPeriodicTable(page)
  const thorium = page.getByTestId('period-element-Th')
  await thorium.focus()
  expectElementCellLayout(await elementCellMetrics(thorium, 'Th 焦点'))
  await expect(thorium.locator('small')).toBeVisible()
})

const pinnedGroups = (page: Page) => page.locator('.command-pinned > [data-toolbar-group]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.toolbarGroup).filter((id): id is string => Boolean(id)))
const activeTabId = (page: Page) => page.locator('.document-tab[aria-selected="true"]').getAttribute('data-testid')

test('主动移除的排布组可从更多功能单独加回，并保留其他固定项与重启结果', async () => {
  const { app, page } = await launchApp()
  await resize(page, app, 1520, 900)
  // 先额外固定「设置」，再主动移除「排布」。
  await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: '固定到常用：设置', exact: true }).click()
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toHaveCount(1)
  const arrange = page.locator('[data-toolbar-trigger="group.arrange"]')
  await arrange.click({ button: 'right' })
  await page.getByTestId('toolbar-context-menu').getByRole('menuitem', { name: '从导航栏移除', exact: true }).click()
  await expect(page.locator('[data-toolbar-group="group.arrange"]')).toHaveCount(0)
  const withoutArrange = (await pinnedGroups(page)).filter((id) => id !== 'group.arrange')

  // 更多功能里仍能单独把整组排布加回（任一条目的加号固定整组）。
  await page.getByTestId('mold-overflow').click()
  const arrangeRows = page.locator('.more-command-row').filter({ has: page.locator('[data-command-id^="arrange."]') })
  await expect(arrangeRows).toHaveCount(8)
  await arrangeRows.first().locator('.pin-command').click()
  await expect(page.locator('[data-toolbar-group="group.arrange"]')).toHaveCount(1)
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toHaveCount(1)
  const restored = await pinnedGroups(page)
  expect(restored.filter((id) => id !== 'group.arrange')).toEqual(withoutArrange)
  expect(restored.filter((id) => id === 'group.arrange')).toHaveLength(1)
  expect(restored.filter((id) => id === 'tools.settings')).toHaveLength(1)
  await page.screenshot({ path: test.info().outputPath(`arrange-restored-${test.info().project.name}.png`) })

  // 重启后设置与排布各出现一次；放宽窗口后仍可见。
  await page.reload()
  await expect(page.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/, { timeout: 45_000 })
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toHaveCount(1)
  await expect(page.locator('[data-toolbar-group="group.arrange"]')).toHaveCount(1)
  expect(await pinnedGroups(page)).toEqual(restored)
  await resize(page, app, 1024, 700)
  await resize(page, app, 1520, 900)
  await expect(page.locator('[data-toolbar-trigger="group.arrange"]')).toBeVisible()
  await expect(page.locator('[data-toolbar-group="tools.settings"]')).toBeVisible()
})

test('窄窗折叠的下一个标签在两个不同文稿间真正切换', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const firstTab = await activeTabId(page)
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('[data-testid^="document-tab-"]')).toHaveCount(2)
  await expect.poll(() => activeTabId(page)).not.toBe(firstTab)
  const secondTab = await activeTabId(page)
  // 新标签要等上一份图稿的草稿写完才建好，先等它的编辑器就绪再写入。
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)

  // 固定若干命令后再固定「下一个标签」，随后缩窄到 1024，它作为最后一项被临时收起。
  await resize(page, app, 1024, 700)
  for (const name of ['打开', '清空最近文件', '关于 MolDesign', '快捷键一览', '全选', '清空画布', '导出图片 PNG', '导出图片 SVG', '下一个标签']) {
    await page.getByTestId('mold-overflow').click()
    await page.getByRole('button', { name: `固定到常用：${name}`, exact: true }).click()
  }
  await expect(page.locator('[data-toolbar-group="window.next"]')).toHaveClass(/toolbar-collapsed/)

  // 从更多功能的折叠项切到另一份文稿，再切回。
  await page.getByTestId('mold-overflow').click()
  await page.locator('.more-commands [data-command-id="window.next"]').click()
  await expect.poll(() => activeTabId(page)).toBe(firstTab)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await page.getByTestId('mold-overflow').click()
  await page.locator('.more-commands [data-command-id="window.next"]').click()
  await expect.poll(() => activeTabId(page)).toBe(secondTab)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await page.screenshot({ path: test.info().outputPath(`next-tab-two-documents-${test.info().project.name}.png`) })
})
