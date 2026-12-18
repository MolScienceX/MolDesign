import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, waitForTabEditor } from './helpers'

test.afterEach(closeApps)

const canvasBox = async (page: Page) => {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  return box
}

const at = (box: { x: number; y: number }, x: number, y: number) => ({ x: box.x + x, y: box.y + y })

const placeBenzene = async (page: Page, box: { x: number; y: number }, x: number, y: number) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await page.mouse.click(at(box, x, y).x, at(box, x, y).y)
}

const readRings = async (page: Page) => page.evaluate(() => {
  const atoms = [...document.querySelectorAll('[data-atom-id]')].map((element) => {
    const box = element.getBoundingClientRect()
    return { id: Number(element.getAttribute('data-atom-id')), x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }).sort((a, b) => a.x - b.x)
  const rings: Array<{ ids: number[]; minX: number; maxX: number; minY: number; maxY: number; cx: number; cy: number }> = []
  for (const atom of atoms) {
    const last = rings[rings.length - 1]
    if (!last || atom.x - last.maxX > 60) rings.push({ ids: [atom.id], minX: atom.x, maxX: atom.x, minY: atom.y, maxY: atom.y, cx: atom.x, cy: atom.y })
    else {
      last.ids.push(atom.id)
      last.minX = Math.min(last.minX, atom.x)
      last.maxX = Math.max(last.maxX, atom.x)
      last.minY = Math.min(last.minY, atom.y)
      last.maxY = Math.max(last.maxY, atom.y)
      last.cx = (last.minX + last.maxX) / 2
      last.cy = (last.minY + last.maxY) / 2
    }
  }
  return rings
})

const setupScene = async (page: Page) => {
  const box = await canvasBox(page)
  for (const x of [360, 640, 920]) await placeBenzene(page, box, x, 400)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(18)
  // 右侧放一对括号，作为“非目标对象不被改选”的对照。
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(at(box, 1100, 330).x, at(box, 1100, 330).y)
  await page.mouse.down()
  await page.mouse.move(at(box, 1180, 470).x, at(box, 1180, 470).y, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'select:rectangle')
  await page.mouse.click(at(box, 220, 620).x, at(box, 220, 620).y)
  await expect(page.locator('[data-bracket-selected="true"]')).toHaveCount(0)
  return { box, rings: await readRings(page) }
}

const selectedAtoms = (page: Page) => page.evaluate(() => [...(window.ketcher!.editor.selection()?.atoms ?? [])].sort((a, b) => a - b))

const outlineStyle = async (page: Page) => page.locator('.mold-selection-outline').first().evaluate((element) => {
  const style = getComputedStyle(element)
  const box = element.getBoundingClientRect()
  return {
    tag: element.tagName,
    fill: style.fill,
    fillOpacity: style.fillOpacity,
    stroke: style.stroke,
    dash: style.strokeDasharray,
    width: style.strokeWidth,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    path: element.getAttribute('d') ?? '',
  }
})

const expectTemporaryAppearance = async (page: Page, tag: 'rect' | 'path') => {
  await expect(page.locator('.mold-selection-outline')).toHaveCount(1)
  const style = await outlineStyle(page)
  expect(style.tag.toLowerCase()).toBe(tag)
  // 兼容两种写法：fill 自带 alpha，或 fill + 独立的 fill-opacity。
  expect(style.fill === 'rgb(174, 11, 42)' || style.fill.startsWith('rgba(174, 11, 42')).toBe(true)
  const alpha = style.fill.startsWith('rgba(') ? Number(style.fill.slice(style.fill.lastIndexOf(',') + 1, -1)) : Number(style.fillOpacity)
  expect(alpha).toBeCloseTo(0.14, 2)
  expect(style.stroke).toBe('rgb(139, 144, 150)')
  expect(style.dash).toBe('5px, 4px')
  expect(style.width).toBe('1.25px')
  return style
}

test('矩形拖选按住显示灰虚线红填充，松手后临时外观消失且选区不变', async () => {
  const { page } = await launchApp()
  const { box, rings } = await setupScene(page)
  const structureBefore = await page.evaluate(() => window.ketcher!.getMolfile())
  const dirtyBefore = await page.getByTestId('document-state').innerText()
  const undoBefore = await page.locator('.command-zones').getByRole('button', { name: /^撤销/ }).isDisabled()

  await page.mouse.move(at(box, 280, 300).x, at(box, 280, 300).y)
  await page.mouse.down()
  await page.mouse.move(at(box, 780, 520).x, at(box, 780, 520).y, { steps: 8 })
  const style = await expectTemporaryAppearance(page, 'rect')
  expect(style.box.x).toBeGreaterThanOrEqual(Math.round(at(box, 280, 300).x) - 3)
  expect(style.box.y).toBeGreaterThanOrEqual(Math.round(at(box, 280, 300).y) - 3)
  await page.screenshot({ path: test.info().outputPath('rectangle-held.png') })
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await selectedAtoms(page)).toEqual([...rings[0].ids, ...rings[1].ids].sort((a, b) => a - b))
  expect(await page.locator('[data-bracket-selected="true"]').count()).toBe(0)
  await page.screenshot({ path: test.info().outputPath('rectangle-released.png') })
  expect(await page.evaluate(() => window.ketcher!.getMolfile())).toBe(structureBefore)
  expect(await page.getByTestId('document-state').innerText()).toBe(dirtyBefore)
  expect(await page.locator('.command-zones').getByRole('button', { name: /^撤销/ }).isDisabled()).toBe(undoBefore)

  // 反向框选：从右下往左上盖住第三个环。
  await page.mouse.move(at(box, 1000, 520).x, at(box, 1000, 520).y)
  await page.mouse.down()
  await page.mouse.move(at(box, 860, 300).x, at(box, 860, 300).y, { steps: 8 })
  await expectTemporaryAppearance(page, 'rect')
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await selectedAtoms(page)).toEqual([...rings[2].ids].sort((a, b) => a - b))
})

test('凹形套索沿真实轮廓填色，凹口外对象不被选中', async () => {
  const { page } = await launchApp()
  const { box, rings } = await setupScene(page)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'select:lasso')
  const route = [[250, 300], [1000, 300], [1000, 320], [840, 320], [840, 480], [1000, 480], [1000, 540], [250, 540]]
  await page.mouse.move(at(box, route[0][0], route[0][1]).x, at(box, route[0][0], route[0][1]).y)
  await page.mouse.down()
  for (const [x, y] of route.slice(1)) {
    await page.mouse.move(at(box, x, y).x, at(box, x, y).y, { steps: 6 })
  }
  const style = await expectTemporaryAppearance(page, 'path')
  // 轮廓是真实折线（含凹口），不是包住第三环的矩形。
  expect(style.path.split('L').length - 1).toBeGreaterThanOrEqual(8)
  const third = rings[2]
  expect(style.box.x).toBeLessThan(third.cx)
  expect(style.box.x + style.box.width).toBeGreaterThan(third.cx)
  expect(style.box.y).toBeLessThan(third.cy)
  expect(style.box.y + style.box.height).toBeGreaterThan(third.cy)
  await page.screenshot({ path: test.info().outputPath('lasso-held.png') })
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  const selected = await selectedAtoms(page)
  expect(selected).toEqual([...rings[0].ids, ...rings[1].ids].sort((a, b) => a - b))
  expect(selected.some((id) => third.ids.includes(id))).toBe(false)
  await page.screenshot({ path: test.info().outputPath('lasso-released.png') })
})

test('缩放后拖选跟随轮廓，Esc 与切标签无残留，另一标签可用', async () => {
  const { page } = await launchApp()
  const { box } = await setupScene(page)
  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-in').click()
  await page.waitForTimeout(250)
  const rings = await readRings(page)
  const third = rings[2]
  // 模拟渲染选项刷新：下一次按下的手势仍应恢复本编辑器的拖选样式。
  await page.evaluate(() => {
    const options = window.ketcher!.editor.render.options as { lassoStyle?: Record<string, unknown> }
    options.lassoStyle = { stroke: 'gray', 'stroke-width': '1px' }
  })
  await page.mouse.move(third.minX - 30, third.minY - 30)
  await page.mouse.down()
  await page.mouse.move(third.maxX + 30, third.maxY + 30, { steps: 6 })
  await expectTemporaryAppearance(page, 'rect')
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await selectedAtoms(page)).toEqual([...third.ids].sort((a, b) => a - b))

  // Esc 让引擎停止更新拖选图形，但不会清临时图形；适配层清掉当前手势轮廓。
  // 拖动过程中已应用的选区不回滚，松手后保持该次拖选最后一次更新的选区。
  const second = rings[1]
  await page.mouse.move(second.minX - 30, second.minY - 30)
  await page.mouse.down()
  await page.mouse.move(second.maxX + 30, second.maxY + 30, { steps: 6 })
  await expect(page.locator('.mold-selection-outline')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await page.mouse.move(second.maxX + 60, second.maxY + 40, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await selectedAtoms(page)).toEqual([...second.ids].sort((a, b) => a - b))

  // 取消后再次拖选仍可用。
  const first = rings[0]
  await page.mouse.move(first.minX - 30, first.minY - 30)
  await page.mouse.down()
  await page.mouse.move(first.maxX + 30, first.maxY + 30, { steps: 6 })
  await expectTemporaryAppearance(page, 'rect')
  await page.mouse.up()
  expect(await selectedAtoms(page)).toEqual([...first.ids].sort((a, b) => a - b))

  // 另一个标签：同样有临时外观，切走再切回不留残影。
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await waitForTabEditor(page, page.locator('.document-tab').last())
  const secondBox = await canvasBox(page)
  await placeBenzene(page, secondBox, 400, 400)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.mouse.move(at(secondBox, 300, 300).x, at(secondBox, 300, 300).y)
  await page.mouse.down()
  await page.mouse.move(at(secondBox, 520, 500).x, at(secondBox, 520, 500).y, { steps: 6 })
  await expectTemporaryAppearance(page, 'rect')
  await page.locator('.document-tab-name').first().evaluate((element) => (element as HTMLElement).click())
  await expect(page.locator('[data-ketcher-editor]:visible .mold-selection-outline')).toHaveCount(0)
  await page.locator('.document-tab-name').nth(1).evaluate((element) => (element as HTMLElement).click())
  await waitForTabEditor(page, page.locator('.document-tab').nth(1))
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.mouse.click(at(secondBox, 200, 600).x, at(secondBox, 200, 600).y)
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await page.mouse.move(at(secondBox, 260, 260).x, at(secondBox, 260, 260).y)
  await page.mouse.down()
  await page.mouse.move(at(secondBox, 560, 540).x, at(secondBox, 560, 540).y, { steps: 6 })
  await expectTemporaryAppearance(page, 'rect')
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(6)
})

test('同色普通路径与矩形不被拖选外观修改，Esc 后仍在', async () => {
  const { page } = await launchApp()
  const { box, rings } = await setupScene(page)
  const decoration = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="editor-workspace"]')
    if (!host) throw new Error('找不到画布容器')
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('data-testid', 'same-color-deco')
    svg.setAttribute('width', '170')
    svg.setAttribute('height', '90')
    svg.style.cssText = 'position:absolute;left:12px;top:12px;pointer-events:none;z-index:0'
    const rect = document.createElementNS(ns, 'rect')
    rect.setAttribute('x', '4')
    rect.setAttribute('y', '4')
    rect.setAttribute('width', '60')
    rect.setAttribute('height', '30')
    for (const [name, value] of Object.entries({ fill: '#ae0b2a', 'fill-opacity': '0.14', stroke: '#8b9096', 'stroke-dasharray': '5 4', 'stroke-width': '1.25' })) rect.setAttribute(name, value)
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', 'M90 8 L150 8 L150 60 Z')
    for (const [name, value] of Object.entries({ fill: '#ae0b2a', 'fill-opacity': '0.14', stroke: '#8b9096', 'stroke-dasharray': '5 4', 'stroke-width': '1.25' })) path.setAttribute(name, value)
    svg.append(rect, path)
    host.append(svg)
    return svg.outerHTML
  })
  const decorationHtml = () => page.evaluate(() => document.querySelector('[data-testid="same-color-deco"]')?.outerHTML ?? null)
  expect(await decorationHtml()).toBe(decoration)

  // 非拖选时保持原样。
  await page.mouse.move(at(box, 200, 650).x, at(box, 200, 650).y)
  expect(await decorationHtml()).toBe(decoration)

  // 矩形拖选中与 Esc 后都不改同色普通图形。
  await page.mouse.move(at(box, 280, 300).x, at(box, 280, 300).y)
  await page.mouse.down()
  await page.mouse.move(at(box, 780, 520).x, at(box, 780, 520).y, { steps: 6 })
  await expectTemporaryAppearance(page, 'rect')
  expect(await decorationHtml()).toBe(decoration)
  await page.keyboard.press('Escape')
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await decorationHtml()).toBe(decoration)
  // Esc 停止更新拖选图形，但不回滚拖动中已应用的选区；继续移动、松手不得留残影。
  await page.mouse.move(at(box, 760, 500).x, at(box, 760, 500).y, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await decorationHtml()).toBe(decoration)
  expect(await selectedAtoms(page)).toEqual([...rings[0].ids, ...rings[1].ids].sort((a, b) => a - b))

  // 凹形套索拖选中同样保持原样。
  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  const route = [[250, 300], [1000, 300], [1000, 320], [840, 320], [840, 480], [1000, 480], [1000, 540], [250, 540]]
  await page.mouse.move(at(box, route[0][0], route[0][1]).x, at(box, route[0][0], route[0][1]).y)
  await page.mouse.down()
  for (const [x, y] of route.slice(1)) await page.mouse.move(at(box, x, y).x, at(box, x, y).y, { steps: 5 })
  await expectTemporaryAppearance(page, 'path')
  expect(await decorationHtml()).toBe(decoration)
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  expect(await decorationHtml()).toBe(decoration)
})

test('真实结构 SVG 里的灰色无填充图形不被拖选样式或 Esc 清理', async () => {
  const { page } = await launchApp()
  const { box } = await setupScene(page)
  const baseline = await page.evaluate(() => {
    const svg = window.ketcher!.editor.render.clientArea.querySelector('svg')
    if (!svg) throw new Error('找不到结构 SVG')
    const path = document.createElementNS(svg.namespaceURI, 'path')
    for (const [name, value] of Object.entries({ stroke: '#808080', fill: 'none', id: 'gray-path', d: 'M10 10L30 30' })) path.setAttribute(name, value)
    const rect = document.createElementNS(svg.namespaceURI, 'rect')
    for (const [name, value] of Object.entries({ stroke: '#808080', fill: 'none', id: 'gray-rect', x: '4', y: '4', width: '12', height: '16' })) rect.setAttribute(name, value)
    svg.append(path, rect)
    return { path: path.outerHTML, rect: rect.outerHTML }
  })
  const grayState = () => page.evaluate(() => {
    const svg = window.ketcher!.editor.render.clientArea.querySelector('svg')
    const read = (id: string) => {
      const element = document.getElementById(id) as SVGElement | null
      if (!element) return null
      const style = getComputedStyle(element)
      return {
        html: element.outerHTML,
        connected: element.isConnected && element.parentNode === svg,
        fill: style.fill,
        stroke: style.stroke,
        dash: style.strokeDasharray,
        className: element.getAttribute('class') ?? '',
      }
    }
    return { path: read('gray-path'), rect: read('gray-rect') }
  })
  const expectGrayUntouched = async () => {
    const state = await grayState()
    expect(state.path, '灰色 path 被移除').not.toBeNull()
    expect(state.rect, '灰色 rect 被移除').not.toBeNull()
    expect(state.path!.html).toBe(baseline.path)
    expect(state.rect!.html).toBe(baseline.rect)
    expect(state.path!.connected).toBe(true)
    expect(state.rect!.connected).toBe(true)
    expect(state.path!.fill).toBe('none')
    expect(state.rect!.fill).toBe('none')
    expect(state.path!.stroke).toBe('rgb(128, 128, 128)')
    expect(state.rect!.stroke).toBe('rgb(128, 128, 128)')
    expect(state.path!.dash).toBe('none')
    expect(state.path!.className).toBe('')
  }

  await page.waitForTimeout(250)
  await expectGrayUntouched()
  // 空闲 Esc 不清理真实画布里的灰线图形。
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  await expectGrayUntouched()

  // 矩形拖选按住、Esc、继续移动、松手期间都不改这些真实节点。
  await page.mouse.move(at(box, 280, 300).x, at(box, 280, 300).y)
  await page.mouse.down()
  await page.mouse.move(at(box, 780, 520).x, at(box, 780, 520).y, { steps: 6 })
  await expect(page.locator('.mold-selection-outline')).toHaveCount(1)
  await expectGrayUntouched()
  await page.keyboard.press('Escape')
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await expectGrayUntouched()
  await page.mouse.move(at(box, 760, 500).x, at(box, 760, 500).y, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await expectGrayUntouched()

  // 下一次矩形与下一次套索同样不改。
  await page.mouse.move(at(box, 250, 280).x, at(box, 250, 280).y)
  await page.mouse.down()
  await page.mouse.move(at(box, 800, 540).x, at(box, 800, 540).y, { steps: 6 })
  await expect(page.locator('.mold-selection-outline')).toHaveCount(1)
  await expectGrayUntouched()
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await expectGrayUntouched()

  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  const route = [[250, 300], [1000, 300], [1000, 320], [840, 320], [840, 480], [1000, 480], [1000, 540], [250, 540]]
  await page.mouse.move(at(box, route[0][0], route[0][1]).x, at(box, route[0][0], route[0][1]).y)
  await page.mouse.down()
  for (const [x, y] of route.slice(1)) await page.mouse.move(at(box, x, y).x, at(box, x, y).y, { steps: 5 })
  await expect(page.locator('.mold-selection-outline')).toHaveCount(1)
  await expectGrayUntouched()
  await page.mouse.up()
  await expect(page.locator('.mold-selection-outline')).toHaveCount(0)
  await expectGrayUntouched()
})
