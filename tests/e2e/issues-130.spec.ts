import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mockSaveDialog } from './helpers'

const testDirectory = path.resolve('test-results', 'issues-130')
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

async function copyWithCtrlC() {
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'C' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' })
  })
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

test('R5 rectangle selection and eraser execute the current tool', async () => {
  const page = await launch()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  const atomBounds = await page.locator('[data-ketcher-editor]:visible [data-atom-id]').evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  }))
  const left = Math.min(...atomBounds.map((rect) => rect.left)) - 30
  const top = Math.min(...atomBounds.map((rect) => rect.top)) - 30
  const right = Math.max(...atomBounds.map((rect) => rect.right)) + 30
  const bottom = Math.max(...atomBounds.map((rect) => rect.bottom)) + 30
  expect(left).toBeGreaterThanOrEqual(bounds!.x)
  expect(top).toBeGreaterThanOrEqual(bounds!.y)
  await page.mouse.move(left, top)
  await page.mouse.down()
  await page.mouse.move(right, bottom, { steps: 8 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBeGreaterThan(0)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.locator('.left-tool-panel').getByTestId('mold-erase').click()
  await page.locator('[data-ketcher-editor]:visible [data-bondid="0"]').click({ force: true })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(1)
  expect(errors).toEqual([])
})

for (const tool of ['bracket-square', 'bracket-round', 'bracket-curly'] as const) {
  test(`R9 ${tool} can be drawn, moved and deleted`, async () => {
    const page = await launch()
    const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
    const bounds = await canvas.boundingBox()
    if (tool !== 'bracket-square') await page.getByTestId('mold-bracket-square').click({ delay: 550 })
    await page.locator('.left-tool-panel').getByTestId(`mold-${tool}`).click()
    await page.mouse.move(bounds!.x + 220, bounds!.y + 180)
    await page.mouse.down()
    await page.mouse.move(bounds!.x + 340, bounds!.y + 300, { steps: 6 })
    await page.mouse.up()
    await expect(page.locator('.bracket-path')).toHaveCount(2)
    await expect(page.locator('.bracket-path').first()).toHaveCSS('stroke-width', '3px')
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
    const path = page.locator('.bracket-path').first()
    const before = await path.getAttribute('transform')
    const point = await path.evaluate((node) => {
      const pathElement = node as SVGPathElement
      const local = pathElement.getPointAtLength(pathElement.getTotalLength() / 2)
      const screen = local.matrixTransform(pathElement.getScreenCTM()!)
      return { x: screen.x, y: screen.y }
    })
    await page.mouse.click(point.x, point.y)
    await expect(path).toHaveAttribute('data-bracket-selected', 'true')
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + 20, point.y + 20, { steps: 5 })
    await page.mouse.up()
    await expect(path).toHaveCSS('stroke-width', '3px')
    expect(await path.getAttribute('transform')).not.toBe(before)
    await page.keyboard.press('Delete')
    await expect(page.locator('.bracket-path')).toHaveCount(0)
  })
}

test('R9 switching bracket types immediately creates, moves and deletes each one', async () => {
  const page = await launch()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  for (const [index, tool] of ['bracket-square', 'bracket-round', 'bracket-curly'].entries()) {
    const x = bounds!.x + 180 + index * 150
    const y = bounds!.y + 150
    if (tool !== 'bracket-square') await page.getByTestId('mold-bracket-square').click({ delay: 550 })
    await page.locator('.left-tool-panel').getByTestId(`mold-${tool}`).click()
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 110, y + 120, { steps: 6 })
    await page.mouse.up()
    await expect(page.locator('.bracket-path')).toHaveCount(2)
    await expect(page.locator('.bracket-path').first()).toHaveCSS('stroke-width', '3px')
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
    const path = page.locator('.bracket-path').first()
    const before = await path.getAttribute('transform')
    const point = await path.evaluate((node) => {
      const pathElement = node as SVGPathElement
      const local = pathElement.getPointAtLength(pathElement.getTotalLength() / 2)
      const screen = local.matrixTransform(pathElement.getScreenCTM()!)
      return { x: screen.x, y: screen.y }
    })
    await page.mouse.click(point.x, point.y)
    await expect(path).toHaveAttribute('data-bracket-selected', 'true')
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + 12, point.y + 12, { steps: 4 })
    await page.mouse.up()
    await expect(path).toHaveCSS('stroke-width', '3px')
    expect(await path.getAttribute('transform')).not.toBe(before)
    if (index === 0) {
      await page.screenshot({ path: test.info().outputPath('R9-bracket-square.png') })
    }
    await page.keyboard.press('Delete')
    await expect(page.locator('.bracket-path')).toHaveCount(0)
  }
  expect(errors).toEqual([])
})

test('R20 perspective sliders update a cloned structure without errors', async () => {
  const page = await launch()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const slider = page.getByRole('slider', { name: 'X轴倾斜' })
  const initial = await page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)).not.toBe(initial)
  for (let index = 0; index < 9; index++) {
    await page.keyboard.press(index % 2 === 0 ? 'ArrowLeft' : 'ArrowRight')
  }
  await expect(page.locator('.perspective-panel [role="alert"]')).toHaveCount(0)
  await page.getByRole('button', { name: '重置', exact: true }).click()
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)).toBeCloseTo(initial)
  expect(errors).toEqual([])
})


test('R3 inline text commits with Enter, starts empty and reflects formatting', async () => {
  const page = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 300, y: 220 } })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill('abc')
  await editor.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.getByRole('button', { name: '加粗', exact: true }).click()
  await expect(page.getByRole('button', { name: '加粗', exact: true })).toHaveClass(/tool-active/)
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  await canvas.click({ position: { x: 460, y: 340 } })
  const second = page.getByTestId('inline-text-editor')
  await expect(second).toBeEmpty()
  await second.fill('d')
  await canvas.click({ position: { x: 570, y: 410 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(2)
  await expect(page.getByTestId('inline-text-editor')).toBeEmpty()
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()].map((text) => text.content))).not.toContain('dabc')
})

test('R7 bold drawing mode and atom colors update the actual SVG', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection({ bonds: [0] }))
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect(page.locator('[data-ketcher-editor]:visible [data-bondid="0"]')).toHaveCSS('stroke-width', '3.2px')
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect(page.locator('[data-ketcher-editor]:visible [data-bondid="0"]')).not.toHaveCSS('stroke-width', '3.2px')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect(page.locator('.left-tool-panel').getByTestId('mold-bond-bold')).toHaveClass(/tool-active/)
  await expect(page.locator('.left-tool-panel').getByTestId('mold-bond-bold')).toHaveAttribute('title', /Esc 退出/)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.mouse.move(500, 450)
  await page.mouse.down()
  await page.mouse.move(580, 450, { steps: 5 })
  await page.mouse.up()
  const added = page.locator('[data-ketcher-editor]:visible [data-bondid]').last()
  await expect(added).toHaveCSS('stroke-width', '3.2px')
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]')).toHaveCSS('fill', 'rgb(26, 115, 232)')
})


test('R15 eight mixed operations undo and redo in chronological order', async () => {
  const page = await launch()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const atom = page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]')
  const bond = page.locator('[data-ketcher-editor]:visible [data-bondid="0"]')
  const setMolecule = async (smiles: string) => {
    await page.evaluate((value) => window.ketcher!.setMolecule(value), smiles)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(smiles.length)
  }
  const color = async (value: string) => {
    await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
    await page.getByRole('button', { name: '颜色', exact: true }).click()
    await page.getByRole('textbox', { name: '颜色十六进制' }).fill(value)
    await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  }
  const bracket = async (x: number) => {
    await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
    await page.mouse.move(x, 430)
    await page.mouse.down()
    await page.mouse.move(x + 90, 510, { steps: 4 })
    await page.mouse.up()
  }

  await setMolecule('C')
  await setMolecule('CC')
  await page.evaluate(() => window.ketcher!.editor.selection({ bonds: [0] }))
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect(bond).toHaveCSS('stroke-width', '3.2px')
  await bracket(400)
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await color('#AE0B2A')
  await expect(atom).toHaveCSS('fill', 'rgb(174, 11, 42)')
  await setMolecule('CCO')
  await bracket(550)
  await expect(page.locator('.bracket-path')).toHaveCount(4)
  await color('#1A73E8')
  await expect(atom).toHaveCSS('fill', 'rgb(26, 115, 232)')

  await page.keyboard.press('Control+Z')
  await expect(atom).toHaveCSS('fill', 'rgb(174, 11, 42)')
  await expect(page.getByRole('alert')).toContainText('已撤销：颜色与样式')
  await page.keyboard.press('Control+Z')
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(2)
  await page.keyboard.press('Control+Z')
  await expect(atom).not.toHaveCSS('fill', 'rgb(174, 11, 42)')
  await page.keyboard.press('Control+Z')
  await expect(page.locator('.bracket-path')).toHaveCount(0)
  await page.keyboard.press('Control+Z')
  await expect(bond).not.toHaveCSS('stroke-width', '3.2px')
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(1)
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)

  const atomCounts = [1, 2]
  for (const count of atomCounts) {
    await page.keyboard.press('Control+Y')
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(count)
  }
  await page.keyboard.press('Control+Y')
  await expect(bond).toHaveCSS('stroke-width', '3.2px')
  await page.keyboard.press('Control+Y')
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.keyboard.press('Control+Y')
  await expect(atom).toHaveCSS('fill', 'rgb(174, 11, 42)')
  await page.keyboard.press('Control+Y')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await page.keyboard.press('Control+Y')
  await expect(page.locator('.bracket-path')).toHaveCount(4)
  await page.keyboard.press('Control+Y')
  await expect(atom).toHaveCSS('fill', 'rgb(26, 115, 232)')
})


test('R10 enhanced stereo explains disabled state and activates for chiral structures', async () => {
  const page = await launch()
  const button = page.locator('.left-tool-panel').getByTestId('mold-enhanced-stereo')
  await button.click()
  await expect(page.getByRole('alert')).toContainText('请先绘制/选中手性中心')
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C[C@H](N)O')
    const editor = window.ketcher!.editor
    const struct = editor.struct().clone()
    struct.bonds.get(1)!.stereo = 1
    editor.struct(struct)
    editor.selection({ atoms: [1] })
  })
  await button.click()
  await expect(button).toHaveClass(/tool-active/)
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('R11-R13 image and convert icons have distinct semantic paths', async () => {
  const page = await launch()
  const image = page.locator('.left-tool-panel').getByTestId('mold-image')
  const convert = page.getByRole('button', { name: '转化', exact: true })
  await expect(image.locator('svg rect')).toBeVisible()
  await expect(image.locator('svg circle')).toBeVisible()
  await expect(page.locator('.left-tool-panel').getByTestId('mold-transform-rotate')).toHaveCount(0)
  expect(await convert.locator('svg path').getAttribute('d')).toContain('a5 5')
  expect(await convert.locator('svg path').getAttribute('d')).not.toBe('M3 12h15M13 5l7 7-7 7')
  await page.screenshot({ path: test.info().outputPath('R11-R13-icons.png') })
})

test('R16/R18 settings preview clamps values and shares the font list', async () => {
  const page = await launch()
  await page.getByTestId('mold-bottom-toolbar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 320, y: 230 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  const font = page.getByTestId('text-format-toolbar').getByRole('combobox', { name: '字体', exact: true })
  await expect(font).toBeVisible()
  const toolbarFonts = await font.locator('option').evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value))
  const toolbarLabels = await font.locator('option').evaluateAll((nodes) => nodes.map((node) => node.textContent))
  expect(toolbarFonts).toHaveLength(13)
  await editor.press('Escape')
  await expect(editor).toHaveCount(0)
  await page.getByRole('button', { name: '样式', exact: true }).click()
  const preview = page.getByTestId('style-preview-canvas')
  await expect(preview.locator('svg')).toBeVisible({ timeout: 15_000 })
  await expect(preview.locator('[data-bondid="0"]')).toBeVisible()
  await page.getByLabel('键线宽').fill('2.8')
  await expect(preview.locator('[data-bondid="0"]')).toHaveCSS('stroke-width', '3px')
  await page.screenshot({ path: test.info().outputPath('R16-settings-preview.png') })
  await page.getByLabel('键线宽').fill('99')
  await expect(page.getByLabel('键线宽')).toHaveValue('10')
  const settingsFont = page.getByRole('dialog').getByRole('combobox', { name: '字体', exact: true })
  const settingsFonts = await settingsFont.locator('option').evaluateAll((nodes) => nodes.map((node) => node.textContent))
  expect(settingsFonts).toEqual(toolbarLabels)
  await page.getByRole('button', { name: '取消', exact: true }).click()
})

test('R19 object alignment translates connected fragments without distortion', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO.CC')
    window.ketcher!.editor.selection('all')
  })
  const componentMetrics = async (metric: 'min' | 'mid' | 'max') => page.evaluate((mode) => {
    const struct = window.ketcher!.editor.struct()
    const points = [...struct.atoms.entries()].map(([id, atom]) => ({ id, x: atom.pp.x }))
    const selected = new Set(points.map((point) => point.id))
    const adjacency = new Map<number, number[]>()
    for (const bond of struct.bonds.values()) {
      adjacency.set(bond.begin, [...(adjacency.get(bond.begin) ?? []), bond.end])
      adjacency.set(bond.end, [...(adjacency.get(bond.end) ?? []), bond.begin])
    }
    const visited = new Set<number>()
    const groups: number[][] = []
    for (const point of points) {
      if (visited.has(point.id)) continue
      const queue = [point.id]
      const group: number[] = []
      while (queue.length) {
        const id = queue.shift()!
        if (visited.has(id)) continue
        visited.add(id)
        group.push(id)
        queue.push(...(adjacency.get(id) ?? []).filter((next) => selected.has(next)))
      }
      groups.push(group)
    }
    return groups.map((group) => {
      const xs = group.map((id) => struct.atoms.get(id)!.pp.x)
      return mode === 'min' ? Math.min(...xs) : mode === 'max' ? Math.max(...xs) : (Math.min(...xs) + Math.max(...xs)) / 2
    })
  }, metric)
  for (const [name, metric] of [['左对齐', 'min'], ['水平居中', 'mid'], ['右对齐', 'max']] as const) {
    await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
    const command = page.getByRole('button', { name, exact: true })
    await command.click()
    const metrics = await componentMetrics(metric)
    expect(Math.max(...metrics) - Math.min(...metrics)).toBeCloseTo(0)
    await expect(command).toBeHidden()
  }
})


async function exportSvg(page: Page, filePath: string) {
  await mockSaveDialog(app, filePath, 'svg')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  const menu = page.locator('.full-menu-popup')
  await menu.getByRole('button', { name: /^导出 ▸$/ }).click()
  await menu.getByRole('button', { name: '导出图片 SVG', exact: true }).click()
}

test('R21 Ctrl+C copies only the selection and offscreen SVG excludes editor states', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO.N')
    window.ketcher!.editor.selection({ atoms: [0, 1, 2], bonds: [0, 1] })
  })
  await copyWithCtrlC()
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), { timeout: 30_000 }).toContain('CF_ENHMETAFILE')
  await expect.poll(async () => {
    const ket = await page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))
    if (!ket.startsWith('{')) return 0
    return Object.values(JSON.parse(ket) as Record<string, { atoms?: unknown[] }>).flatMap((value) => value.atoms ?? []).length
  }).toBe(3)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 600, y: 420 } })
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(7)

  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2], bonds: [0, 1] }))
  const target = path.join(testDirectory, 'selection.svg')
  await exportSvg(page, target)
  await expect.poll(async () => {
    const { readFile } = await import('node:fs/promises')
    try {
      return await readFile(target, 'utf8')
    } catch {
      return ''
    }
  }).toContain('<svg')
  const { readFile } = await import('node:fs/promises')
  const svg = await readFile(target, 'utf8')
  expect(svg).not.toMatch(/#57ff8f|#0097A8|#CCFFDD/i)
  expect(svg).not.toContain('data-bracket-selected')
  expect(Number.isFinite(Number(/width="([0-9.]+)"/.exec(svg)?.[1]))).toBe(true)
  expect(Number.isFinite(Number(/height="([0-9.]+)"/.exec(svg)?.[1]))).toBe(true)
})


test('R21 selection SVG contains the selected brackets and mapped colors', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 260, bounds!.y + 180)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 500, bounds!.y + 360, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const target = path.join(testDirectory, 'selection-brackets.svg')
  await exportSvg(page, target)
  const { readFile } = await import('node:fs/promises')
  await expect.poll(async () => {
    try {
      return await readFile(target, 'utf8')
    } catch {
      return ''
    }
  }).toContain('bracket-path')
  const svg = await readFile(target, 'utf8')
  expect((svg.match(/class="bracket-path"/g) ?? [])).toHaveLength(2)
  expect(svg).toContain('rgb(26, 115, 232)')
  expect(svg).not.toContain('data-bracket-selected')
})
