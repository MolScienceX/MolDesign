import { copyFile, readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync, strFromU8 } from 'fflate'
import { closeApps, launchApp, mockSaveDialog } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const atomScreen = (page: Page, index = 0) => page.evaluate((atomIndex) => {
  const struct = window.ketcher!.editor.struct()
  const atom = [...struct.atoms.values()][atomIndex]
  const render = window.ketcher!.editor.render
  const rect = render.clientArea.getBoundingClientRect()
  const canvas = { x: atom.pp.x * render.options.microModeScale, y: atom.pp.y * render.options.microModeScale }
  return {
    x: rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom,
    y: rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom,
  }
}, index)

const editorText = (page: Page) => page.getByTestId('atom-label-input').innerText()

const selectChar = (page: Page, charIndex: number) => page.evaluate((index) => {
  const editor = document.querySelector<HTMLElement>('.atom-label-editor [contenteditable="true"]')!
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  let seen = 0
  while (node) {
    const text = node.textContent ?? ''
    if (index < seen + text.length) {
      const range = document.createRange()
      range.setStart(node, index - seen)
      range.setEnd(node, index - seen + 1)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    seen += text.length
    node = walker.nextNode()
  }
  throw new Error('标签中找不到目标字符')
}, charIndex)

interface LabelText {
  text: string
  weight: string
  family: string
  fontSize: string
  style: string
  dy: string | null
  underline: string
  italic: string
}

/** 同一原子由引擎拆成元素、H、下标三个 text；用两个原子的 x 中点分出第一个端基。 */
const labelTexts = (page: Page): Promise<LabelText[]> => page.evaluate(() => {
  const root = document.querySelector('.editor-tab-content.active') ?? document
  const nodes = [...root.querySelectorAll<SVGTextElement>('[data-ketcher-editor] svg text')]
  const left = Number.parseFloat(nodes.find((node) => node.getAttribute('data-atom-id') === '0')?.getAttribute('x') ?? '0')
  const right = Number.parseFloat(nodes.find((node) => node.getAttribute('data-atom-id') === '1')?.getAttribute('x') ?? '1000')
  const threshold = (left + right) / 2
  return nodes
    .filter((node) => ['C', 'H', '3'].includes((node.textContent ?? '').trim()) && Number.parseFloat(node.getAttribute('x') ?? '0') < threshold)
    .map((node) => ({
      text: (node.textContent ?? '').trim(),
      weight: getComputedStyle(node).fontWeight,
      family: node.style.fontFamily,
      fontSize: node.style.fontSize,
      style: node.getAttribute('style') ?? '',
      dy: node.querySelector('tspan')?.getAttribute('dy') ?? null,
      underline: node.style.textDecoration,
      italic: node.style.fontStyle,
    }))
})

const chemistry = (page: Page) => page.evaluate(async () => {
  const ketcher = window.ketcher!
  // 基本属性会按当前选区计算；核对整分子时先清掉标签编辑留下的选中。
  ketcher.editor.selection(null)
  const struct = ketcher.editor.struct()
  const props = await ketcher.structService.calculate({ struct: await ketcher.getKet(), properties: ['gross', 'monoisotopic-mass'] })
  return {
    gross: String(props.gross).replace(/\s/g, ''),
    mass: Number(props['monoisotopic-mass']),
    bonds: [...struct.bonds.values()].map((bond) => [bond.begin, bond.end, bond.type]),
    atoms: [...struct.atoms.values()].map((atom) => atom.label),
  }
})

const toolbar = (page: Page) => page.locator('[data-variant="float"]')
const normalWeight = (weight?: string) => weight === undefined || weight === 'normal' || weight === '400'

/** 第一个端基各字符的实际计算字号和字形边界，用于确认画布真的按设置值绘制。 */
const labelGlyphs = (page: Page) => page.evaluate(() => {
  const root = document.querySelector('.editor-tab-content.active') ?? document
  const nodes = [...root.querySelectorAll<SVGTextElement>('[data-ketcher-editor] svg text')]
  const left = Number.parseFloat(nodes.find((node) => node.getAttribute('data-atom-id') === '0')?.getAttribute('x') ?? '0')
  const right = Number.parseFloat(nodes.find((node) => node.getAttribute('data-atom-id') === '1')?.getAttribute('x') ?? '1000')
  return nodes
    .filter((node) => ['C', 'H', '3'].includes((node.textContent ?? '').trim()) && Number.parseFloat(node.getAttribute('x') ?? '0') < (left + right) / 2)
    .map((node) => {
      const glyph = node.querySelector('tspan') ?? node
      const box = (glyph as SVGGraphicsElement).getBBox()
      return {
        text: (node.textContent ?? '').trim(),
        parentSize: getComputedStyle(node).fontSize,
        size: getComputedStyle(glyph).fontSize,
        family: getComputedStyle(glyph).fontFamily,
        height: box.height,
        width: box.width,
      }
    })
})

const clPositions = (page: Page) => page.evaluate(() => {
  const atom = window.ketcher!.editor.render.ctab.atoms.get(0)!
  const node = atom.visel.paths.map((path: { node: Node }) => path.node as Element)
    .find((element) => element.localName === 'text' && element.textContent === 'Cl') as SVGTextElement
  return [0, 1].map((index) => {
    const point = node.getStartPositionOfChar(index)
    return { x: point.x, y: point.y }
  })
})

const storedRuns = async (filePath: string) => {
  const files = unzipSync(new Uint8Array(await readFile(filePath)))
  const styling = files['styling.json'] ? JSON.parse(strFromU8(files['styling.json'])) as {
    colorOverrides: Array<{ atomLabels?: Record<string, { runs?: Array<Record<string, unknown>> }> }>
  } : null
  return styling?.colorOverrides[0]?.atomLabels?.['0']?.runs ?? []
}

const atomLabelBoxes = (page: Page, atomIndex: number) => page.evaluate((index) => {
  const atom = window.ketcher!.editor.render.ctab.atoms.get(index)!
  return atom.visel.paths.map((item: { node: Node }) => item.node as Element)
    .filter((node) => node.localName === 'text')
    .map((node) => {
      const rect = node.getBoundingClientRect()
      const glyph = node.querySelector('tspan') ?? node
      return { text: node.textContent, left: rect.left, right: rect.right, width: rect.width, height: rect.height, fontSize: getComputedStyle(glyph).fontSize }
    })
}, atomIndex)

/** 6 倍栅格化重叠计数，直接量笔画而不是 style。 */
const rasterOverlap = (page: Page, svg: string, group: 0 | 1) => page.evaluate(async ({ raw, groupIndex }) => {
  const doc = new DOMParser().parseFromString(raw, 'image/svg+xml')
  const root = doc.documentElement
  const box = root.getAttribute('viewBox')!.split(/\s+/).map(Number)
  const texts = [...root.querySelectorAll('text')]
  const start = groupIndex * 3
  const width = Math.ceil(box[2] * 6)
  const height = Math.ceil(box[3] * 6)
  const mask = async (index: number) => {
    const clone = root.cloneNode(true) as SVGSVGElement
    clone.setAttribute('width', String(width))
    clone.setAttribute('height', String(height))
    ;[...clone.querySelectorAll('text')].forEach((node, nodeIndex) => { if (nodeIndex !== index) node.remove() })
    for (const node of clone.querySelectorAll('path,line,polyline,polygon,circle,ellipse,rect,image')) node.remove()
    const image = new Image()
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }))
    try {
      image.src = url
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      return context.getImageData(0, 0, width, height).data
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const masks = await Promise.all([start, start + 1, start + 2].map(mask))
  const overlap = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
    let count = 0
    for (let index = 3; index < a.length; index += 4) if (a[index] >= 128 && b[index] >= 128) count += 1
    return count
  }
  return { labels: texts.slice(start, start + 3).map((node) => node.textContent), crossCH: overlap(masks[0], masks[1]), crossH3: overlap(masks[1], masks[2]) }
}, { raw: svg, groupIndex: group })

const openLabel = async (page: Page, viaTextTool = false) => {
  const point = await atomScreen(page)
  if (viaTextTool) {
    await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
    await page.mouse.click(point.x, point.y)
  } else {
    await page.mouse.dblclick(point.x, point.y)
  }
  await expect(page.getByTestId('atom-label-input')).toBeVisible()
  await expect(toolbar(page)).toBeVisible()
}

test('只把 H 加粗、3 改上标：化学值不变，撤销/重做、重开与 SVG 只落在目标字符', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const before = await chemistry(page)
  expect(before.gross).toBe('C2H6')

  await openLabel(page)
  expect(await editorText(page)).toBe('CH₃')
  await selectChar(page, 1)
  await toolbar(page).getByRole('button', { name: '加粗', exact: true }).click()
  await selectChar(page, 2)
  await toolbar(page).getByRole('button', { name: '上标', exact: true }).click()
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)

  const styled = await labelTexts(page)
  expect(normalWeight(styled.find((item) => item.text === 'C')?.weight)).toBe(true)
  expect(styled.find((item) => item.text === 'H')?.weight).toBe('700')
  expect(Number(styled.find((item) => item.text === '3')?.dy)).toBeLessThan(0)

  // 一次提交只记一条历史：撤销一次回到修前，重做一次复原。
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  const undone = await labelTexts(page)
  expect(normalWeight(undone.find((item) => item.text === 'H')?.weight)).toBe(true)
  expect(Number(undone.find((item) => item.text === '3')?.dy)).toBeGreaterThan(0)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  const redone = await labelTexts(page)
  expect(redone.find((item) => item.text === 'H')?.weight).toBe('700')
  expect(Number(redone.find((item) => item.text === '3')?.dy)).toBeLessThan(0)
  expect(await chemistry(page)).toEqual(before)

  const saved = info.outputPath('label-char.mold'), reopened = info.outputPath('label-char-reopened.mold')
  await saveMold(page, app, saved)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  const reloaded = await labelTexts(page)
  expect(reloaded.find((item) => item.text === 'H')?.weight).toBe('700')
  expect(Number(reloaded.find((item) => item.text === '3')?.dy)).toBeLessThan(0)
  expect(await chemistry(page)).toEqual(before)

  const svg = await exportSvg(page, app, info.outputPath('label-char.svg'))
  const exported = await page.evaluate((raw) => {
    const doc = new DOMParser().parseFromString(raw, 'image/svg+xml')
    return [...doc.querySelectorAll('text')]
      .filter((node) => ['C', 'H', '3'].includes((node.textContent ?? '').trim()))
      .map((node) => ({
        text: (node.textContent ?? '').trim(),
        weight: (node as SVGElement).style.fontWeight,
        dy: node.querySelector('tspan')?.getAttribute('dy') ?? null,
      }))
  }, svg)
  expect(['700', 'bold']).toContain(exported.find((item) => item.text === 'H')?.weight)
  expect(Number(exported.find((item) => item.text === '3')?.dy)).toBeLessThan(0)
  expect(normalWeight(exported.find((item) => item.text === 'C')?.weight)).toBe(true)
})

test('字体、斜体、下划线只作用于所选字符，其余字符与化学值保持', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const before = await chemistry(page)
  await openLabel(page)
  await selectChar(page, 0)
  await toolbar(page).getByLabel('字体').selectOption('Times New Roman')
  await toolbar(page).getByTestId('atom-label-color').fill('#841f78')
  await selectChar(page, 1)
  await toolbar(page).getByRole('button', { name: '斜体', exact: true }).click()
  await toolbar(page).getByLabel('字号').fill('18')
  await selectChar(page, 2)
  await toolbar(page).getByRole('button', { name: '下划线', exact: true }).click()
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)

  const styles = await labelTexts(page)
  expect(styles.find((item) => item.text === 'C')?.family).toContain('Times New Roman')
  expect(styles.find(item => item.text === 'C')?.style).toContain('132, 31, 120')
  expect(styles.find(item => item.text === 'H')?.style).not.toContain('132, 31, 120')
  expect(styles.find((item) => item.text === 'H')?.italic).toBe('italic')
  expect(styles.find((item) => item.text === 'H')?.fontSize).toBe('18px')
  expect(styles.find((item) => item.text === '3')?.underline).toBe('underline')
  expect(styles.find((item) => item.text === 'H')?.family ?? '').not.toContain('Times New Roman')
  expect(await chemistry(page)).toEqual(before)
})

test('文本工具与双击进入同一结构标签编辑，Esc 取消、Enter 只提交一次', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const before = await chemistry(page)
  await openLabel(page, true)
  await expect(page.locator('.inline-text-editor')).toHaveCount(0)
  expect(await editorText(page)).toBe('CH₃')
  await selectChar(page, 1)
  await toolbar(page).getByRole('button', { name: '加粗', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
  expect(await chemistry(page)).toEqual(before)
  expect(normalWeight((await labelTexts(page)).find((item) => item.text === 'H')?.weight)).toBe(true)

  await openLabel(page)
  // 中文输入法组合期间的回车只交给输入法，不提交标签。
  const composingEditor = page.getByTestId('atom-label-input')
  await composingEditor.evaluate((node) => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  })
  await expect(composingEditor).toBeVisible()
  await selectChar(page, 1)
  await toolbar(page).getByRole('button', { name: '加粗', exact: true }).click()
  await page.getByTestId('atom-label-input').press('Enter')
  await page.waitForTimeout(300)
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
  expect((await labelTexts(page)).find((item) => item.text === 'H')?.weight).toBe('700')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(normalWeight((await labelTexts(page)).find((item) => item.text === 'H')?.weight)).toBe(true)
})

test('切换图稿不串格式，原稿逐字符样式保留', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await openLabel(page)
  await selectChar(page, 1)
  await toolbar(page).getByRole('button', { name: '加粗', exact: true }).click()
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)
  await expect.poll(async () => (await labelTexts(page)).find((item) => item.text === 'H')?.weight).toBe('700')

  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await expect.poll(async () => normalWeight((await labelTexts(page)).find((item) => item.text === 'H')?.weight)).toBe(true)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  await expect.poll(async () => (await labelTexts(page)).find((item) => item.text === 'H')?.weight).toBe('700')
})

test('CH₃ 的 H 设 24 px 后画布实际字号、字形、重开与 SVG 一致，C 和 3 不变', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const before = await labelGlyphs(page)
  expect(before.find((item) => item.text === 'H')?.size).toBe('13.3333px')

  await openLabel(page)
  await selectChar(page, 1)
  await toolbar(page).getByLabel('字号').fill('24')
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)
  const after = await labelGlyphs(page)
  expect(after.find((item) => item.text === 'H')?.size).toBe('24px')
  expect(after.find((item) => item.text === 'H')!.height).toBeGreaterThan(before.find((item) => item.text === 'H')!.height * 1.5)
  expect(after.find((item) => item.text === 'C')?.size).toBe('13.3333px')
  expect(after.find((item) => item.text === '3')?.size).toBe('13.3333px')

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect((await labelGlyphs(page)).find((item) => item.text === 'H')?.size).toBe('13.3333px')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  expect((await labelGlyphs(page)).find((item) => item.text === 'H')?.size).toBe('24px')

  const saved = info.outputPath('size-24.mold'), reopened = info.outputPath('size-24-reopened.mold')
  await saveMold(page, app, saved)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  const reloaded = await labelGlyphs(page)
  expect(reloaded.find((item) => item.text === 'H')?.size).toBe('24px')
  expect(reloaded.find((item) => item.text === 'C')?.size).toBe('13.3333px')

  const svg = await exportSvg(page, app, info.outputPath('size-24.svg'))
  const exported = await page.evaluate((raw) => {
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-10000px;top:0'
    host.append(document.importNode(new DOMParser().parseFromString(raw, 'image/svg+xml').documentElement, true))
    document.body.append(host)
    try {
      return [...host.querySelectorAll<SVGTextElement>('text')]
        .filter((node) => node.textContent === 'H')
        .map((node) => ({ size: getComputedStyle(node.querySelector('tspan') ?? node).fontSize, height: node.getBBox().height }))
    } finally {
      host.remove()
    }
  }, svg)
  expect(exported[0]?.size).toBe('24px')
  expect(exported[0]?.height).toBeGreaterThan(20)

  // 再改小字号，画布按新值显示，撤销回到 24 px。
  await openLabel(page)
  await selectChar(page, 1)
  await toolbar(page).getByLabel('字号').fill('10')
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)
  expect((await labelGlyphs(page)).find((item) => item.text === 'H')?.size).toBe('10px')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect((await labelGlyphs(page)).find((item) => item.text === 'H')?.size).toBe('24px')
})

test('同一 H 先设 Georgia 18 再设 Verdana 24：文件、重开与撤销保留最后一次', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const before = await chemistry(page)

  await openLabel(page)
  await selectChar(page, 1)
  await toolbar(page).getByLabel('字体').selectOption('Georgia')
  await toolbar(page).getByLabel('字号').fill('18')
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)
  let glyph = (await labelGlyphs(page)).find((item) => item.text === 'H')!
  expect(glyph.family).toContain('Georgia')
  expect(glyph.size).toBe('18px')

  await openLabel(page)
  await selectChar(page, 1)
  await toolbar(page).getByLabel('字体').selectOption('Verdana')
  await toolbar(page).getByLabel('字号').fill('24')
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(300)
  glyph = (await labelGlyphs(page)).find((item) => item.text === 'H')!
  expect(glyph.family).toContain('Verdana')
  expect(glyph.size).toBe('24px')

  const saved = info.outputPath('twice.mold'), reopened = info.outputPath('twice-reopened.mold')
  await saveMold(page, app, saved)
  const runs = await storedRuns(saved)
  expect(runs).toHaveLength(1)
  expect(runs[0]).toMatchObject({ start: 1, end: 2, fontSize: 24, fontFamily: 'Verdana' })

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  glyph = (await labelGlyphs(page)).find((item) => item.text === 'H')!
  expect(glyph.family).toContain('Georgia')
  expect(glyph.size).toBe('18px')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  glyph = (await labelGlyphs(page)).find((item) => item.text === 'H')!
  expect(glyph.family).toContain('Verdana')
  expect(glyph.size).toBe('24px')
  expect(await chemistry(page)).toEqual(before)

  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  glyph = (await labelGlyphs(page)).find((item) => item.text === 'H')!
  expect(glyph.family).toContain('Verdana')
  expect(glyph.size).toBe('24px')
  expect(await chemistry(page)).toEqual(before)
})

test('Cl 只给首字符或末字符设上下标时，另一个字符的基线不动', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('ClCl'))
  const before = await clPositions(page)
  expect(before[1].y).toBeCloseTo(before[0].y, 1)

  const applyScript = async (index: number, name: '上标' | '下标') => {
    await openLabel(page)
    await selectChar(page, index)
    await toolbar(page).getByRole('button', { name, exact: true }).click()
    await page.getByTestId('atom-label-apply').click()
    await page.waitForTimeout(300)
  }
  const undo = async () => {
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(300)
  }
  const expectUnmoved = (after: Array<{ x: number; y: number }>, index: number) => {
    expect(after[index].y).toBeCloseTo(before[index].y, 1)
  }

  await applyScript(0, '上标')
  let after = await clPositions(page)
  expect(after[0].y).toBeLessThan(before[0].y - 1)
  expectUnmoved(after, 1)
  await undo()
  expect((await clPositions(page))[1].y).toBeCloseTo(before[1].y, 1)

  await applyScript(0, '下标')
  after = await clPositions(page)
  expect(after[0].y).toBeGreaterThan(before[0].y + 1)
  expectUnmoved(after, 1)
  await undo()

  await applyScript(1, '上标')
  after = await clPositions(page)
  expect(after[1].y).toBeLessThan(before[1].y - 1)
  expectUnmoved(after, 0)
  await undo()

  await applyScript(1, '下标')
  after = await clPositions(page)
  expect(after[1].y).toBeGreaterThan(before[1].y + 1)
  expectUnmoved(after, 0)
  await undo()

  // 保存重开后仍只移动末字符。
  await applyScript(1, '上标')
  const saved = info.outputPath('cl-sup.mold'), reopened = info.outputPath('cl-sup-reopened.mold')
  await saveMold(page, app, saved)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  after = await clPositions(page)
  expect(after[1].y).toBeLessThan(before[1].y - 1)
  expectUnmoved(after, 0)
})

const setTerminalHSize = async (page: Page, atomIndex: number, size: number) => {
  const point = await atomScreen(page, atomIndex)
  await page.mouse.dblclick(point.x, point.y)
  await expect(page.getByTestId('atom-label-input')).toBeVisible()
  await selectChar(page, 1)
  await toolbar(page).getByLabel('字号').fill(String(size))
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(350)
}

const setTerminalSize = async (page: Page, atomIndex: number, charIndex: number, size: number) => {
  const point = await atomScreen(page, atomIndex)
  await page.mouse.dblclick(point.x, point.y)
  await expect(page.getByTestId('atom-label-input')).toBeVisible()
  await selectChar(page, charIndex)
  await toolbar(page).getByLabel('字号').fill(String(size))
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(350)
}

const orderedText = (boxes: Array<{ text: string; left: number }>) => [...boxes].sort((a, b) => a.left - b.left).map((item) => item.text).join('')

test('乙烷左右端基把 H 放大到 24/48/96 时字符不互相遮挡，C 与键位置不动', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))

  for (const size of [24, 48, 96]) {
    await setTerminalHSize(page, 0, size)
    const boxes = await atomLabelBoxes(page, 0)
    const c = boxes.find((item) => item.text === 'C')!
    const h = boxes.find((item) => item.text === 'H')!
    const count = boxes.find((item) => item.text === '3')!
    const center = await atomScreen(page, 0)
    expect((c.left + c.right) / 2, `左端 ${size}px C 仍锚在键端`).toBeCloseTo(center.x, 0)
    expect(h.right, `左端 ${size}px H 不得压住 3`).toBeLessThan(count.left)
    expect(count.right, `左端 ${size}px 3 不得压住 C`).toBeLessThan(c.left)
  }

  for (const size of [24, 48, 96]) {
    await setTerminalHSize(page, 1, size)
    const boxes = await atomLabelBoxes(page, 1)
    const c = boxes.find((item) => item.text === 'C')!
    const h = boxes.find((item) => item.text === 'H')!
    const count = boxes.find((item) => item.text === '3')!
    const center = await atomScreen(page, 1)
    expect((c.left + c.right) / 2, `右端 ${size}px C 仍锚在键端`).toBeCloseTo(center.x, 0)
    expect(h.left, `右端 ${size}px H 不得压住 C`).toBeGreaterThan(c.right)
    expect(h.right, `右端 ${size}px H 不得压住 3`).toBeLessThan(count.left)
  }

  // 再改小、撤销、重做仍保持排字规则。
  await setTerminalHSize(page, 0, 10)
  let left = await atomLabelBoxes(page, 0)
  expect(left.find((item) => item.text === 'H')!.right).toBeLessThan(left.find((item) => item.text === '3')!.left)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  left = await atomLabelBoxes(page, 0)
  expect(left.find((item) => item.text === 'H')!.right).toBeLessThan(left.find((item) => item.text === '3')!.left)

  // 放大画布后横向关系不变，左右端基仍可辨认。
  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  await page.waitForTimeout(400)
  for (const atomIndex of [0, 1]) {
    const boxes = await atomLabelBoxes(page, atomIndex)
    const c = boxes.find((item) => item.text === 'C')!
    const h = boxes.find((item) => item.text === 'H')!
    const count = boxes.find((item) => item.text === '3')!
    expect(h.right).toBeLessThan(count.left)
    expect(Math.abs(atomIndex === 0 ? count.right - c.left : h.left - c.right)).toBeLessThan(3)
  }
})

test('含两个碳和一条键的完整乙烷：导出 SVG 栅格无重叠，保存重开与 PNG 保持', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await setTerminalHSize(page, 0, 48)
  await setTerminalHSize(page, 1, 48)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.waitForTimeout(300)
  expect((await chemistry(page)).gross).toBe('C2H6')

  const svg = await exportSvg(page, app, info.outputPath('ethane-spacing.svg'))
  const labels = await page.evaluate((raw) => [...new DOMParser().parseFromString(raw, 'image/svg+xml').querySelectorAll('text')].map((node) => node.textContent), svg)
  expect(labels).toEqual(['C', 'H', '3', 'C', 'H', '3'])
  for (const group of [0, 1] as const) {
    const overlaps = await rasterOverlap(page, svg, group)
    expect(overlaps.labels).toEqual(['C', 'H', '3'])
    expect(overlaps.crossCH, `第 ${group + 1} 个端基 C/H 笔画重叠`).toBe(0)
    expect(overlaps.crossH3, `第 ${group + 1} 个端基 H/3 笔画重叠`).toBe(0)
  }

  const saved = info.outputPath('ethane-spacing.mold'), reopened = info.outputPath('ethane-reopened.mold')
  await saveMold(page, app, saved)
  const files = unzipSync(new Uint8Array(await readFile(saved)))
  const ket = JSON.parse(strFromU8(files['content.ket'])) as { mol0: { atoms: unknown[]; bonds: unknown[] } }
  expect(ket.mol0.atoms).toHaveLength(2)
  expect(ket.mol0.bonds).toHaveLength(1)

  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  const reloaded = await atomLabelBoxes(page, 0)
  expect(reloaded.find((item) => item.text === 'H')!.right).toBeLessThan(reloaded.find((item) => item.text === '3')!.left)
  const png = info.outputPath('ethane-spacing.png')
  if (app) await mockSaveDialog(app, png, 'png')
  const downloading = app ? undefined : page.waitForEvent('download', { timeout: 15_000 })
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: /^导出 ▸$/ }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: '导出图片 PNG', exact: true }).click()
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('ethane-spacing.png')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(png)
  }
  await page.waitForTimeout(900)
  const signature = await readFile(png)
  expect([...signature.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
})

test('单独放大端基 C 时保持左端 H₃C、右端 CH₃ 的顺序', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const check = async (atomIndex: number, expected: string) => {
    const boxes = await atomLabelBoxes(page, atomIndex)
    expect(orderedText(boxes), `原子 ${atomIndex} 的字符顺序`).toBe(expected)
    return boxes
  }

  await check(0, 'H3C')
  await check(1, 'CH3')
  for (const size of [24, 48, 72, 96]) {
    await setTerminalSize(page, 0, 0, size)
    const boxes = await check(0, 'H3C')
    expect(boxes.find((item) => item.text === 'H')?.fontSize).toBe('13.3333px')
    expect(boxes.find((item) => item.text === '3')?.fontSize).toBe('13.3333px')
  }
  for (const size of [24, 48, 72, 96]) {
    await setTerminalSize(page, 1, 0, size)
    await check(1, 'CH3')
  }

  // 调小、撤销、重做，再放大画布。
  await setTerminalSize(page, 0, 0, 24)
  await check(0, 'H3C')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await check(0, 'H3C')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  await check(0, 'H3C')
  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  await page.waitForTimeout(400)
  await check(0, 'H3C')
  await check(1, 'CH3')
  expect((await chemistry(page)).gross).toBe('C2H6')
})

test('单独放大两端 C 后完整乙烷保存重开与无选区 SVG/PNG 保持顺序', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await setTerminalSize(page, 0, 0, 48)
  await setTerminalSize(page, 1, 0, 48)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.waitForTimeout(300)
  expect(orderedText(await atomLabelBoxes(page, 0))).toBe('H3C')
  expect(orderedText(await atomLabelBoxes(page, 1))).toBe('CH3')
  expect((await chemistry(page)).gross).toBe('C2H6')

  const svg = await exportSvg(page, app, info.outputPath('carbon-ethane.svg'))
  const svgOrder = await page.evaluate((raw) => {
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-10000px;top:0'
    host.append(document.importNode(new DOMParser().parseFromString(raw, 'image/svg+xml').documentElement, true))
    document.body.append(host)
    try {
      const texts = [...host.querySelectorAll<SVGTextElement>('text')].map((node) => ({ text: node.textContent, left: node.getBoundingClientRect().left }))
      return [texts.slice(0, 3), texts.slice(3, 6)].map((group) => [...group].sort((a, b) => a.left - b.left).map((item) => item.text).join(''))
    } finally {
      host.remove()
    }
  }, svg)
  expect(svgOrder).toEqual(['H3C', 'CH3'])

  const saved = info.outputPath('carbon-ethane.mold'), reopened = info.outputPath('carbon-ethane-reopened.mold')
  await saveMold(page, app, saved)
  const files = unzipSync(new Uint8Array(await readFile(saved)))
  const ket = JSON.parse(strFromU8(files['content.ket'])) as { mol0: { atoms: Array<{ label: string }>; bonds: unknown[] } }
  expect(ket.mol0.atoms.map((atom) => atom.label)).toEqual(['C', 'C'])
  expect(ket.mol0.bonds).toHaveLength(1)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect(orderedText(await atomLabelBoxes(page, 0))).toBe('H3C')
  expect(orderedText(await atomLabelBoxes(page, 1))).toBe('CH3')

  const png = info.outputPath('carbon-ethane.png')
  if (app) await mockSaveDialog(app, png, 'png')
  const downloading = app ? undefined : page.waitForEvent('download', { timeout: 15_000 })
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: /^导出 ▸$/ }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: '导出图片 PNG', exact: true }).click()
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('carbon-ethane.png')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(png)
  }
  await page.waitForTimeout(900)
  const signature = await readFile(png)
  expect([...signature.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
})

test('同一原子的逐字符格式与电子标记可以分别修改、撤销和重开', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('ClC'))
  const canvas = page.locator('.editor-tab-content.active')
  const markAtFirstAtom = async (tool: string, child?: string) => {
    if (child) await page.getByTestId(`mold-${tool}`).click({ delay: 550 })
    await page.getByTestId(`mold-${child ?? tool}`).click()
    const point = await atomScreen(page)
    await page.mouse.click(point.x, point.y)
    await page.mouse.move(260, 210)
  }

  await markAtFirstAtom('charge-plus', 'charge-plus-circle')
  await markAtFirstAtom('radical', 'lone-pair')
  await expect(canvas.locator('.mold-charge-circle')).toHaveCount(1)
  await expect(canvas.locator('.mold-lone-pair')).toHaveCount(2)
  await openLabel(page, true)
  await selectChar(page, 0)
  await toolbar(page).getByRole('button', { name: '加粗', exact: true }).click()
  await page.getByTestId('atom-label-apply').click()
  const before = info.outputPath('circled.mold')
  await saveMold(page, app, before)
  await copyFile(before, info.outputPath('copy.mold'))
  await openFile(page, app, info.outputPath('copy.mold'))
  await expect(canvas.locator('.mold-charge-circle')).toHaveCount(1)
  await expect(canvas.locator('.mold-lone-pair')).toHaveCount(2)
  expect(await storedRuns(before)).toContainEqual(expect.objectContaining({ start: 0, end: 1, bold: true }))

  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const perspective = page.getByRole('dialog', { name: '结构透视' })
  await perspective.getByLabel('X轴角度').fill('35')
  await perspective.getByLabel('Y轴角度').fill('-25')
  const preview = info.outputPath('marked-perspective.mold')
  await saveMold(page, app, preview, /^另存为/)
  const sourceFiles = unzipSync(new Uint8Array(await readFile(before)))
  const previewFiles = unzipSync(new Uint8Array(await readFile(preview)))
  expect(JSON.parse(strFromU8(previewFiles['styling.json']))).toEqual(JSON.parse(strFromU8(sourceFiles['styling.json'])))
  await perspective.getByRole('button', { name: '完成', exact: true }).click()
  for (const shortcut of ['Control+z', 'Control+y']) {
    await page.keyboard.press(shortcut)
    await expect(canvas.locator('.mold-charge-circle')).toHaveCount(1)
    await expect(canvas.locator('.mold-lone-pair')).toHaveCount(2)
  }

  await markAtFirstAtom('charge-plus', 'charge-plus-plain')
  await expect(canvas.locator('.mold-charge-circle')).toHaveCount(0)
  await expect(canvas.locator('.mold-lone-pair')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(canvas.locator('.mold-charge-circle')).toHaveCount(1)
  await page.keyboard.press('Control+y')
  await expect(canvas.locator('.mold-charge-circle')).toHaveCount(0)
  const final = info.outputPath('plain.mold')
  await saveMold(page, app, final, /^另存为/)
  expect(await storedRuns(final)).toEqual(await storedRuns(before))
  const files = unzipSync(await readFile(final))
  const styled = JSON.parse(strFromU8(files['styling.json'])).colorOverrides[0].atomLabels['0']
  expect(styled.lonePair).toBe(true)
  expect(styled.chargeCircle).toBeFalsy()
  const atom = JSON.parse(strFromU8(files['content.ket'])).mol0.atoms[0]
  expect(atom).toMatchObject({ label: 'Cl', charge: 1 })
})
