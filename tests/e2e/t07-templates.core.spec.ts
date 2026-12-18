import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const openStructure = async (page: Page) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toBeVisible()
}

test('实验模板与结构模板相邻，实验分类可进入返回并切回结构模板', async () => {
  const { page } = await launchApp()
  const experimental = page.locator('.left-tool-panel').getByTestId('mold-template-exp')
  const structure = page.locator('.left-tool-panel').getByTestId('mold-template-lib')
  await expect(experimental).toBeVisible()
  await expect(structure).toBeVisible()
  const boxes = await Promise.all([experimental.boundingBox(), structure.boundingBox()])
  expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x)
  expect(boxes[1]!.x - (boxes[0]!.x + boxes[0]!.width)).toBeLessThanOrEqual(4)

  await experimental.click({ delay: 550 })
  const panel = page.getByTestId('experimental-template-panel')
  await expect(panel).toBeVisible()
  await expect(panel).toHaveAttribute('aria-label', '实验模板分类')
  await panel.getByTestId('experimental-category-tlc').click()
  await expect(panel.getByTestId('experimental-category-view')).toContainText('薄层色谱')
  await panel.getByTitle('返回分类').click()
  await panel.getByTestId('experimental-category-equipment').click()
  await expect(panel.locator('header strong')).toHaveText('化学器材')
  await expect(panel.locator('.experimental-equipment-tile')).toHaveCount(30)
  await panel.getByTitle('收起实验模板').click()
  await expect(panel).toHaveCount(0)
  await expect(experimental).toBeFocused()

  await openStructure(page)
  await expect(page.getByTestId('template-panel')).toHaveAttribute('aria-label', '模板分类')
  await page.getByTitle('收起模板库').click()
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await expect(structure).toBeFocused()
})

test('两个入口互斥切换，结构模板搜索和最近使用仍可放置', async () => {
  const { page } = await launchApp()
  const experimental = page.locator('.left-tool-panel').getByTestId('mold-template-exp')
  const structure = page.locator('.left-tool-panel').getByTestId('mold-template-lib')

  await experimental.click({ delay: 550 })
  await expect(page.getByTestId('experimental-template-panel')).toBeVisible()
  await structure.click()
  await expect(page.getByTestId('experimental-template-panel')).toHaveCount(0)
  await expect(page.getByTestId('template-panel')).toBeVisible()
  await experimental.click({ delay: 550 })
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await expect(page.getByTestId('experimental-template-panel')).toBeVisible()
  await experimental.click({ delay: 550 })

  await structure.click()
  const search = page.getByTestId('template-search')
  await search.fill('苯')
  const benzene = page.getByTestId('template-select-official-218-benzene')
  await expect(benzene).toBeVisible({ timeout: 20_000 })
  await benzene.click()
  await expect(benzene).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 760, y: 520 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 15_000 }).toBe(6)

  if (await page.getByTestId('template-panel').count() === 0) await structure.click()
  const recent = page.getByTestId('template-group-recent')
  await expect(recent).toBeVisible()
  if (!(await recent.getAttribute('class'))?.includes('active')) await recent.click()
  await expect(page.getByTestId('template-select-official-218-benzene')).toBeVisible()
})

test('结构模板双列面板收紧外侧留白且卡片宽度与预览不变', async () => {
  const { page } = await launchApp()
  await openStructure(page)
  await page.getByTestId('template-group-Rings').click()
  await expect(page.getByTestId('template-structure-panel')).toBeVisible()
  await expect(page.locator('.template-card')).toHaveCount(27)
  const preview = page.locator('.template-card .template-preview img').first()
  await expect(preview).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  const metrics = await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('[data-testid="template-structure-panel"]')!
    const cards = [...panel.querySelectorAll<HTMLElement>('.template-card')]
    const p = panel.getBoundingClientRect()
    const boxes = cards.map((card) => card.getBoundingClientRect())
    return {
      panelWidth: p.width,
      cardWidths: boxes.map((box) => box.width),
      leftInset: boxes[0].x - p.x,
      rightInset: boxes[1] ? p.right - boxes[1].right : null,
      cardImageHeights: [...panel.querySelectorAll<HTMLImageElement>('.template-preview img')].map((img) => img.getBoundingClientRect().height),
      justify: getComputedStyle(panel.querySelector<HTMLElement>('.template-grid')!).justifyContent,
    }
  })
  expect(metrics.panelWidth).toBe(400)
  expect(metrics.cardWidths.every((width) => width === 180)).toBe(true)
  expect(metrics.leftInset).toBeGreaterThanOrEqual(0)
  expect(metrics.leftInset).toBeLessThan(30)
  expect(metrics.rightInset).not.toBeNull()
  expect(metrics.rightInset!).toBeGreaterThanOrEqual(0)
  expect(metrics.rightInset!).toBeLessThan(30)
  expect(metrics.justify).toBe('center')
  expect(metrics.cardImageHeights.length).toBeGreaterThan(0)
  expect(metrics.cardImageHeights.every((height) => Math.abs(height - 72) < 1)).toBe(true)
})

test('化学器材从首帧开始稳定三列，返回分类重进不跳宽', async () => {
  const { page, app } = await launchApp()
  if (app) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 700))
  else await page.setViewportSize({ width: 1024, height: 700 })
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 600 })
  const panel = page.getByTestId('experimental-template-panel')
  const base = (await panel.boundingBox())!
  for (let i = 0; i < 2; i++) {
    // Start sampling before dispatch so a one-frame layout cannot pass by settling.
    const monitor = await page.evaluateHandle(() => {
      const frames: number[][] = []
      let frame = 0
      const read = () => {
        const grid = document.querySelector<HTMLElement>('.experimental-equipment-grid')
        if (grid) {
          const columns = new Set(Array.from(grid.children, el => (el as HTMLElement).offsetLeft)).size
          frames.push([columns, grid.closest('aside')!.getBoundingClientRect().width, grid.scrollWidth - grid.clientWidth])
        }
        frame = requestAnimationFrame(read)
      }
      read()
      return { frames, stop: () => cancelAnimationFrame(frame) }
    })
    await panel.getByTestId('experimental-category-equipment').click()
    await expect(panel.locator('.experimental-equipment-tile')).toHaveCount(30)
    await expect.poll(() => monitor.evaluate(({ frames }) => frames.length)).toBeGreaterThanOrEqual(6)
    const frames = await monitor.evaluate(({ frames, stop }) => { stop(); return frames })
    await monitor.dispose()
    for (const frame of frames) expect(frame).toEqual([3, base.width, 0])
    await panel.locator('.experimental-equipment-tile').last().scrollIntoViewIfNeeded()
    await expect(panel.locator('.experimental-equipment-tile').last()).toBeInViewport()
    await panel.getByTitle('返回分类').click()
    await expect(panel.getByTestId('experimental-category-list')).toBeVisible()
  }
})
