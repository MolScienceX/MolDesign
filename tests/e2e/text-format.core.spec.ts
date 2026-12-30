import { expect, test } from '@playwright/test'
import { closeApps, launchApp, continueFromSavedCopy } from './helpers'
import { exportSvg, newDocumentTab, openFile, saveMold, storedKet } from './helpers/documentStyle'

test.afterEach(closeApps)

test('普通段落在原位编辑，四种对齐在不同缩放下保持落点与换行，存盘重开与 SVG 一致', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const editor = page.getByTestId('inline-text-editor')
  const sample = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau.'
  const headings = [['左对齐', 'left'], ['居中', 'center'], ['右对齐', 'right'], ['两端对齐', 'justify']] as const
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvas.click({ position: { x: 140, y: 160 } })
  await editor.fill(sample)
  await editor.press('Shift+Enter')
  await page.keyboard.insertText('Last line')
  const text = canvas.locator('text[data-text-id]')
  for (const [index, [label, alignment]] of headings.entries()) {
    if (index > 0) {
      await page.keyboard.press('Control+=')
      await text.locator('tspan').filter({ hasText: /^Alpha$/ }).click()
    }
    await editor.press('Control+a')
    await page.getByTestId('text-format-toolbar').getByRole('button', { name: label, exact: true }).click()
    await expect(editor).toContainText('Last line')
    const editing = await editor.evaluate(node => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      const boxes: Record<string, { left: number; top: number; height: number }> = {}
      const glyphs: DOMRect[] = []
      let next = walker.nextNode()
      while (next) {
        const value = next.textContent ?? ''
        for (let i = 0; i < value.length; i++) {
          if (!value[i].trim()) continue
          const range = document.createRange()
          range.setStart(next, i)
          range.setEnd(next, i + 1)
          glyphs.push(range.getBoundingClientRect())
        }
        for (const word of ['Alpha', 'gamma', 'theta', 'sigma', 'Last']) {
          const i = value.indexOf(word)
          if (i < 0) continue
          const range = document.createRange()
          range.setStart(next, i)
          range.setEnd(next, i + word.length)
          boxes[word] = range.getBoundingClientRect().toJSON()
        }
        next = walker.nextNode()
      }
      const area = node.getBoundingClientRect()
      const last = glyphs.filter(glyph => Math.abs(glyph.top - boxes.Last.top) < 1)
      return {
        boxes, markup: node.outerHTML, background: getComputedStyle(node).backgroundColor,
        firstRightGap: area.right - Math.max(...glyphs.filter(g => Math.abs(g.top - boxes.Alpha.top) < 1).map(g => g.right)),
        lastLeftGap: last[0].left - area.left, lastRightGap: area.right - last.at(-1)!.right,
      }
    })
    expect(editing.background).toBe('rgba(0, 0, 0, 0)')
    expect(editing.boxes.Last.top).toBeGreaterThan(editing.boxes.Alpha.top)
    if (alignment === 'center') expect(Math.abs(editing.lastLeftGap - editing.lastRightGap)).toBeLessThan(2)
    else if (alignment === 'right') expect(editing.lastRightGap).toBeLessThan(2)
    else expect(editing.lastLeftGap).toBeLessThan(2)
    if (alignment === 'justify') {
      expect(editing.firstRightGap).toBeLessThan(2)
      expect(editing.lastRightGap).toBeGreaterThan(20)
      await page.screenshot({ path: test.info().outputPath('justify-editing.png') })
    }
    await editor.press('Enter')
    await test.info().attach(`paragraph-${alignment}.json`, {
      contentType: 'application/json',
      body: JSON.stringify({ editing, content: await page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()][0].content), rendered: await text.evaluateAll(nodes => nodes.map(node => ({ transform: node.getAttribute('transform'), parts: node.innerHTML }))) }),
    })
    for (const [word, box] of Object.entries(editing.boxes)) {
      const part = text.locator('tspan').filter({ hasText: new RegExp(`^${word}$`) })
      await expect(part).toHaveCount(1)
      const after = await part.boundingBox()
      expect(Math.abs(after!.x - box.left), word).toBeLessThan(2)
      expect(Math.abs(after!.y - box.top), word).toBeLessThan(2)
      expect(Math.abs(after!.height - box.height), word).toBeLessThan(2)
    }
    const content = await page.evaluate(() => JSON.parse([...window.ketcher!.editor.struct().texts.values()][0].content))
    expect(content.root.children.every((p: {format: string}) => p.format === alignment)).toBe(true)
    if (alignment === 'justify') await page.screenshot({ path: test.info().outputPath('justify-canvas.png') })
  }
  const currentAlignment = () => page.evaluate(() => JSON.parse([...window.ketcher!.editor.struct().texts.values()][0].content).root.children[0].format)
  await page.keyboard.press('Control+z')
  await expect.poll(currentAlignment).toBe('right')
  await page.keyboard.press('Control+y')
  await expect.poll(currentAlignment).toBe('justify')
  const file = test.info().outputPath('paragraph.mold')
  await saveMold(page, app, file)
  await continueFromSavedCopy(page, file)
  expect(await storedKet(file)).toContain('justify')
  await newDocumentTab(page)
  await page.getByRole('tab').first().locator('.document-tab-close').click()
  await openFile(page, app, file)
  await expect(text.locator('tspan').filter({ hasText: /^Alpha$/ })).toHaveCount(1)
  const svg = await exportSvg(page, app, test.info().outputPath('paragraph.svg'))
  const compared = await page.evaluate(markup => {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml')
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-30000px;top:0;visibility:hidden'
    const exported = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement
    host.append(exported)
    document.body.append(host)
    const offsets = (svg: SVGSVGElement) => {
      const inverse = svg.getScreenCTM()!.inverse()
      const parts = [...svg.querySelectorAll<SVGTSpanElement>('text[data-text-id] tspan')].filter(p => p.textContent?.trim())
      const points = parts.map(part => {
        const { left, top } = part.getBoundingClientRect()
        return new DOMPoint(left, top).matrixTransform(inverse)
      })
      return parts.map((part, i) => ({ word: part.textContent, x: points[i].x - points[0].x, y: points[i].y - points[0].y }))
    }
    try {
      const native = [...document.querySelectorAll<SVGSVGElement>('[data-ketcher-editor] svg')].find(svg => svg.getBoundingClientRect().width && svg.querySelector('text[data-text-id]'))!
      return { canvas: offsets(native), svg: offsets(exported) }
    } finally { host.remove() }
  }, svg)
  expect(compared.svg.map(p => p.word)).toEqual(compared.canvas.map(p => p.word))
  expect(compared.svg.some(p => p.word === 'Last')).toBe(true)
  expect(new Set(compared.svg.map(p => Math.round(p.y))).size).toBeGreaterThan(2)
  compared.svg.forEach((p, i) => {
    expect(Math.abs(p.x - compared.canvas[i].x)).toBeLessThan(1)
    expect(Math.abs(p.y - compared.canvas[i].y)).toBeLessThan(1)
  })
})

test('绘图态无常驻文字格式，行内上下标和撤销保留实际效果', async () => {
  const { page } = await launchApp()
  await expect(page.getByTestId('text-format-toolbar')).toHaveCount(0)
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 320, y: 230 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(page.getByTestId('text-format-toolbar')).toBeVisible()
  await editor.fill('标题')
  for (const key of ['Enter', 'Escape']) {
    const notCanceled = await editor.evaluate((node, key) =>
      node.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, isComposing: true })), key)
    expect(notCanceled).toBe(true)
    await expect(editor).toHaveText('标题')
  }
  await editor.fill('H2O')
  await editor.evaluate((node) => {
    const text = node.firstChild!
    const range = document.createRange()
    range.setStart(text, 1)
    range.setEnd(text, 2)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.getByRole('button', { name: '上标', exact: true }).click()
  await expect(editor.locator('sup')).toHaveText('2')
  await page.screenshot({ path: test.info().outputPath(`text-format-${test.info().project.name}.png`) })
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  await expect(page.getByTestId('text-format-toolbar')).toHaveCount(0)
  const content = await page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()][0].content)
  expect(content).toContain('"format":64')
  await page.getByRole('button', { name: '撤销（Ctrl+Z）', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(0)
})

test('选中既有文字出现就近浮条，普通输入焦点和关闭会收起', async () => {
  const { page } = await launchApp()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 320, y: 230 } })
  await page.getByTestId('inline-text-editor').fill('标题')
  await page.getByTestId('inline-text-editor').press('Enter')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().click()
  const toolbar = page.getByTestId('text-format-toolbar')
  await expect(toolbar).toBeVisible()
  await toolbar.getByRole('button', { name: '加粗', exact: true }).click()
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor.locator('b, strong')).toHaveText('标题')
  await editor.press('Enter')
  await page.getByTestId('mold-app-settings').click()
  await expect(page.getByRole('dialog', { name: '样式设计' })).toBeVisible()
  await expect(toolbar).toHaveCount(0)
})

test('键盘进入既有文字的字号控件，应用字号并可撤销', async () => {
  const { page } = await launchApp()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 320, y: 230 } })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill('示例标题')
  await editor.press('Enter')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().click()
  const toolbar = page.getByTestId('text-format-toolbar')
  await toolbar.getByRole('combobox', { name: '字体', exact: true }).focus()
  await page.keyboard.press('Tab')
  const size = toolbar.getByRole('spinbutton', { name: '字号', exact: true })
  await expect(size).toBeFocused()
  await size.fill('24')
  await expect(editor.locator('[style*="font-size: 24px"]')).toHaveText('示例标题')
  await editor.press('Enter')
  const content = () => page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()][0]?.content)
  await expect.poll(content).toContain('24px')
  await page.getByRole('button', { name: '撤销（Ctrl+Z）', exact: true }).click()
  await expect.poll(content).not.toContain('24px')
})
