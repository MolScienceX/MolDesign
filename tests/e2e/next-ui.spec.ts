import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'

const testDirectory = path.resolve('test-results', 'next-ui')
let app: ElectronApplication

async function launch() {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  app = await electron.launch({
    ...(executablePath ? { executablePath } : { args: ['dist-test'], cwd: process.cwd() }),
    env: {
      ...process.env,
      MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
      MOLDESIGN_DIALOG_BACKEND: 'electron',
    },
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return page
}

async function chooseBracket(page: Page, tool: string) {
  if (tool !== 'bracket-square') {
    await page.getByTestId('mold-bracket-square').click({ delay: 550 })
    await expect(page.getByTestId(`mold-${tool}`)).toBeVisible()
  }
  await page.locator('.left-tool-panel').getByTestId(`mold-${tool}`).click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', tool.replace('-', '.'))
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  if (!app) return
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  }).catch(() => undefined)
  await app.close()
})

test('uses precise tool selection and non-modal anchored panels', async () => {
  const page = await launch()
  const left = page.locator('.left-tool-panel')
  await left.getByTestId('mold-bonds').click()
  await expect(left.getByTestId('mold-bonds')).toHaveClass(/tool-active/)
  await expect(left.getByTestId('mold-bond-double')).not.toHaveClass(/tool-active/)
  await left.getByTestId('mold-bond-double').click()
  await expect(left.getByTestId('mold-bond-double')).toHaveClass(/tool-active/)
  await expect(left.getByTestId('mold-bonds')).not.toHaveClass(/tool-active/)
  await left.getByTestId('mold-reaction-plus').click()
  await expect(left.getByTestId('mold-reaction-plus')).toHaveClass(/tool-active/)
  await expect(left.getByTestId('mold-bond-double')).not.toHaveClass(/tool-active/)

  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-lasso')).toHaveClass(/tool-active/)
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle')).not.toHaveClass(/tool-active/)
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-text')).toHaveClass(/tool-active/)
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-lasso')).not.toHaveClass(/tool-active/)

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await expect(page.locator('.full-menu-popup')).toBeVisible()
  await page.locator('.shell-brand').click()
  await expect(page.locator('.full-menu-popup')).toHaveCount(0)

  await page.locator('.right-element-panel').getByTitle('元素周期表').click()
  await expect(page.getByTestId('period-picker')).toBeVisible()
  await expect(page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')).toBeVisible()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 80, y: 500 } })
  await expect(page.getByTestId('period-picker')).toHaveCount(0)
  await expect(page.getByTestId('period-table-dialog')).toHaveCount(0)

  await left.getByTestId('mold-template-lib').click()
  const templateLibrary = page.getByTestId('template-panel')
  await expect(templateLibrary).toBeVisible()
  await templateLibrary.getByTestId('template-group-Rings').click()
  await expect(page.locator('.template-card')).toHaveCount(27)
  await expect(page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')).toBeVisible()
  await expect(page.getByTestId('template-lib-dialog')).toHaveCount(0)
  await templateLibrary.getByTitle('收起模板库').click()

  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  const grid = page.getByTestId('mold-grid')
  await expect(grid).toBeVisible()
  expect(await grid.evaluate((node) => getComputedStyle(node).pointerEvents)).toBe('none')
  expect(await page.locator('.canvas-region').evaluate((node) => getComputedStyle(node, '::after').backgroundImage)).toBe('none')
})

test('keeps exactly one active tool and provides useful Chinese tooltips', async () => {
  const page = await launch()
  const left = page.locator('.left-tool-panel')
  const toolIds = [
    'bonds', 'bond-double', 'bond-triple', 'bond-aromatic', 'bond-up', 'bond-down',
    'bond-updown', 'bond-dative', 'bond-hydrogen', 'bond-bold', 'bond-singledouble', 'chain',
    'template-0', 'template-1', 'template-2', 'template-3', 'template-4', 'template-5', 'template-6', 'template-7',
    'reaction-arrow-open-angle', 'reaction-plus', 'bracket-square',
    'charge-plus', 'charge-minus', 'enhanced-stereo', 'rgroup-label',
    'shape-line', 'shape-rectangle', 'shape-ellipse', 'image',
  ]
  for (const id of toolIds) {
    await left.getByTestId(`mold-${id}`).click()
    if (id === 'enhanced-stereo') {
      await expect(page.getByRole('alert')).toContainText('请先绘制/选中手性中心')
      await expect(left.locator('.tool-active')).toHaveCount(1)
      continue
    }
    await expect(left.getByTestId(`mold-${id}`)).toHaveClass(/tool-active/)
    await expect(left.locator('.tool-active')).toHaveCount(1)
    const outline = await left.getByTestId(`mold-${id}`).evaluate((node) => getComputedStyle(node).outlineStyle)
    expect(outline).not.toBe('none')
  }
  expect(await left.getByTestId('mold-enhanced-stereo').getAttribute('title')).toContain('& / or')
  expect(await left.getByTestId('mold-transform-rotate').count()).toBe(0)
  expect(await left.getByTestId('mold-image').getAttribute('title')).toContain('插入图片对象')
})

test('draws, saves and exports brackets and independent colors', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1'))
  await chooseBracket(page, 'bracket-square')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 280, bounds!.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 460, bounds!.y + 340, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await expect(page.getByText('S-Group Properties')).toHaveCount(0)

  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0], bonds: [0] }))
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [1], bonds: [1] }))
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#AE0B2A')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => page.locator('[data-atom-id="0"]').evaluate((node) => (node as HTMLElement).style.color)).toBe('rgb(26, 115, 232)')
  await expect.poll(() => page.locator('[data-atom-id="1"]').evaluate((node) => (node as HTMLElement).style.color)).toBe('rgb(174, 11, 42)')

  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  const moldPath = path.join(testDirectory, 'bracket.mold')
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
  }, moldPath)
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('save')
    item?.click(item, BrowserWindow.getAllWindows()[0], {})
  })
  await expect(page).toHaveTitle('bracket.mold - 分子设计（MolDesign）')
  const archive = unzipSync(await readFile(moldPath))
  const graphics = JSON.parse(strFromU8(archive['graphics.json'])) as { brackets: Array<{ kind: string }> }
  expect(graphics.brackets[0].kind).toBe('square')
  const preview = strFromU8(archive['previews/preview.svg'])
  expect(preview).toContain('bracket-path')
  expect(preview).toContain('scale(40 40)')
  expect(preview).toContain('stroke-width="0.05500000000000001"')
  expect(preview).toContain('fill="none"')
  expect(preview).not.toContain('data-bracket-selected')
  expect(preview).toContain('rgb(26, 115, 232)')
  expect(preview).toContain('rgb(174, 11, 42)')
})

test('keeps bracket export dimensions stable across canvas zoom while model geometry is consistent', async () => {
  const page = await launch()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  for (const [index, tool] of ['bracket-square', 'bracket-round', 'bracket-curly'].entries()) {
    await chooseBracket(page, tool)
    const x = bounds!.x + 230 + index * 170
    await page.mouse.move(x, bounds!.y + 180)
    await page.mouse.down()
    await page.mouse.move(x + 130, bounds!.y + 300, { steps: 5 })
    await page.mouse.up()
  }
  await expect(page.locator('.bracket-path')).toHaveCount(6)
  const previews: string[] = []
  const target = path.join(testDirectory, 'brackets-zoom.mold')
  for (const zoom of [0.5, 2]) {
    await page.evaluate((value) => window.ketcher!.editor.zoom(value), zoom)
    const previousWrite = await stat(target).then((result) => result.mtimeMs).catch(() => 0)
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, target)
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('save')
      item?.click(item, BrowserWindow.getAllWindows()[0], {})
    })
    await expect.poll(() => stat(target).then((result) => result.mtimeMs).catch(() => 0)).toBeGreaterThan(previousWrite)
    const archive = unzipSync(await readFile(target))
    const graphics = JSON.parse(strFromU8(archive['graphics.json'])) as { brackets: Array<{ kind: string }> }
    expect(graphics.brackets.map((bracket) => bracket.kind)).toEqual(['square', 'round', 'curly'])
    const preview = strFromU8(archive['previews/preview.svg'])
    expect((preview.match(/class="bracket-path"/g) ?? []).length).toBe(6)
    expect(preview).toContain('scale(40 40)')
    expect(preview).toContain('fill="none"')
    previews.push(preview)
  }
  const dimension = (svg: string, name: 'width' | 'height') => Number(new RegExp(`<svg[^>]*${name}="([0-9.]+)"`).exec(svg)?.[1])
  // B02 产品规则：导出/预览物理尺寸与保存时画布 zoom 解耦（旧行为“按 zoom 放大 4 倍”已废弃）。
  expect(dimension(previews[1], 'width')).toBeCloseTo(dimension(previews[0], 'width'), 2)
  expect(dimension(previews[1], 'height')).toBeCloseTo(dimension(previews[0], 'height'), 2)
  const modelGeometry = previews.map((svg) => svg.replace(/<svg[^>]+>/, '<svg>'))
  expect(modelGeometry[0]).toBe(modelGeometry[1])
})

test('creates text inline, checks structures live and tilts a selection in 2D', async () => {
  const page = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 300, y: 220 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await expect(page.getByText('文本编辑器', { exact: true })).toHaveCount(0)
  await editor.fill('画布文本')
  await editor.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.getByRole('button', { name: '加粗', exact: true }).click()
  await page.getByRole('combobox', { name: '字体' }).selectOption('SimSun')
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  const textContent = await page.evaluate(() => JSON.parse([...window.ketcher!.editor.struct().texts.values()][0].content))
  expect(textContent.root.children[0].children[0].format).toBe(1)
  expect(textContent.root.children[0].children[0].style).toContain('SimSun')

  await page.evaluate(() => window.ketcher!.setMolecule('C(F)(F)(F)(F)(F)F'))
  await expect(page.getByRole('button', { name: '查看结构问题' })).toBeVisible({ timeout: 15_000 })

  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  const before = await page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const slider = page.getByRole('slider', { name: 'X轴倾斜' })
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await expect(slider).toHaveValue('1')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)).not.toBe(before)
  await page.getByRole('button', { name: '完成', exact: true }).click()

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '结构' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '搜索', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '搜索' })).toContainText('敬请期待')
  await expect(page.getByTestId('template-lib-dialog')).toHaveCount(0)
})

test('pastes a copied structure with colors and brackets at the pointer', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('button', { name: '填充环', exact: true }).click()
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('.mold-ring-fill')).toHaveCount(1)
  await chooseBracket(page, 'bracket-square')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 300, bounds!.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 460, bounds!.y + 340, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'C' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' })
  })
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), { timeout: 30_000 }).toContain('KET')

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 540, y: 420 } })
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(12)
  await expect(page.locator('.bracket-path')).toHaveCount(4)
  await expect(page.locator('.mold-ring-fill')).toHaveCount(2)
})

test('applies bold bonds and inserts an image', async () => {
  const page = await launch()
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 300, bounds!.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 390, bounds!.y + 200, { steps: 6 })
  await page.mouse.up()
  const bondId = await page.evaluate(() => window.ketcher!.editor.struct().bonds.keys().next().value!)
  await expect.poll(() => page.locator(`[data-bondid="${bondId}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('3.2px')

  await page.evaluate((id) => window.ketcher!.editor.selection({ bonds: [id] }), bondId)
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect.poll(() => page.locator(`[data-bondid="${bondId}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('2px')
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect.poll(() => page.locator(`[data-bondid="${bondId}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('3.2px')
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.locator(`[data-bondid="${bondId}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('2px')
  await page.keyboard.press('Control+Y')
  await expect.poll(() => page.locator(`[data-bondid="${bondId}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('3.2px')

  const moldPath = path.join(testDirectory, 'bold.mold')
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
  }, moldPath)
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('save')
    item?.click(item, BrowserWindow.getAllWindows()[0], {})
  })
  await expect(page).toHaveTitle('bold.mold - 分子设计（MolDesign）')
  const archive = unzipSync(await readFile(moldPath))
  const styling = JSON.parse(strFromU8(archive['styling.json'])) as { colorOverrides: Array<{ bondWidths: Record<string, number> }> }
  expect(styling.colorOverrides[0].bondWidths[bondId]).toBe(3.2)

  await page.locator('.left-tool-panel').getByTestId('mold-image').click()
  const chooser = page.waitForEvent('filechooser')
  await canvas.click({ position: { x: 300, y: 300 } })
  await (await chooser).setFiles(path.resolve('resources/icon-preview.png'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().images.size)).toBe(1)
})

test('uses free-form lasso selection and Escape returns to rectangle selection', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C.C.C')
    const editor = window.ketcher!.editor
    const struct = editor.struct().clone()
    const atoms = [...struct.atoms.values()]
    atoms.forEach((atom, index) => {
      atom.pp.x = index * 4
      atom.pp.y = 0
    })
    editor.struct(struct)
  })
  const lasso = page.locator('.bottom-view-bar').getByTestId('mold-select-lasso')
  await lasso.click()
  await expect(lasso).toHaveClass(/tool-active/)
  const atom = page.locator('[data-atom-id="0"]')
  const bounds = await atom.boundingBox()
  const x = bounds!.x + bounds!.width / 2
  const y = bounds!.y + bounds!.height / 2
  await page.mouse.move(x - 30, y - 30)
  await page.mouse.down()
  await page.mouse.move(x + 30, y - 30)
  await page.mouse.move(x + 30, y + 30)
  await page.mouse.move(x - 30, y + 30)
  await page.mouse.move(x - 30, y - 30)
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms ?? [])).toEqual([0])
  await page.keyboard.press('Escape')
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)
  await expect(lasso).not.toHaveClass(/tool-active/)
})

test('persists and inserts a custom template without the native modal', async () => {
  let page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]').click({ button: 'right', force: true })
  await page.locator('.context-menu').getByRole('menuitem', { name: '存储到模板库', exact: true }).click()
  const initialPanel = page.getByTestId('template-panel')
  await expect(initialPanel.getByTestId('template-group-custom')).toHaveClass(/active/)
  await expect(page.locator('.template-preview')).toHaveCount(1)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  })
  await app.close()

  page = await launch()
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  const panel = page.getByTestId('template-panel')
  await panel.getByTestId('template-group-custom').click()
  const insert = page.locator('.template-preview').first()
  await insert.click()
  await expect(insert).toHaveAttribute('data-template-selected', 'true')
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 850, y: 430 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await expect(page.getByRole('dialog').filter({ has: page.getByText('结构库', { exact: true }) })).toHaveCount(0)
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await panel.getByTestId('template-group-custom').click()
  await page.locator('.template-delete').click()
  await expect(page.locator('.template-preview')).toHaveCount(0)
})

test('anchors element pickers beside the toolbar and closes them outside', async () => {
  const page = await launch()
  const anchor = page.locator('.right-element-panel').getByTitle('元素周期表')
  await anchor.click()
  const picker = page.getByTestId('period-picker')
  await expect(picker).toBeVisible()
  expect(await picker.evaluate((node) => getComputedStyle(node).overflow)).toBe('visible')
  const anchorBounds = await anchor.boundingBox()
  const pickerBounds = await picker.boundingBox()
  expect(pickerBounds!.x + pickerBounds!.width).toBeCloseTo(anchorBounds!.x - 6, 0)
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 80, y: 500 } })
  await expect(picker).toHaveCount(0)
})

test('persists grid visibility and scales model geometry with zoom', async () => {
  let page = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  await expect(page.locator('.canvas-region')).toHaveClass(/grid-enabled/)
  await expect.poll(() => page.evaluate(() => window.desktopApi.getGridEnabled())).toBe(true)
  const grid = page.getByTestId('mold-grid')
  const gridScale = () => grid.evaluate((node) => (node as SVGGElement).getScreenCTM()?.a ?? 0)
  const scale = await gridScale()
  await page.evaluate(() => window.ketcher!.editor.zoom(4))
  await expect.poll(gridScale).not.toBe(scale)
  // 网格本身只做模型→canvas 缩放（scale 40），屏幕缩放由 viewBox 决定
  expect(await grid.getAttribute('transform')).toBe('scale(40)')
  expect(await gridScale()).toBeCloseTo(160, 0)
  await app.close()

  page = await launch()
  await expect(page.locator('.canvas-region')).toHaveClass(/grid-enabled/)
  await expect.poll(() => page.evaluate(() => window.desktopApi.getGridEnabled())).toBe(true)
  await expect(page.getByTestId('mold-grid')).toBeVisible()
})
