import { writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'
import { DEFAULT_COMMAND_LAYOUT } from '../../shared/commandLayout'

test.afterEach(closeApps)

async function resize(page: Page, app: Awaited<ReturnType<typeof launchApp>>['app'], width: number): Promise<void> {
  if (app) {
    await app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].setSize(value, 900), width)
  } else {
    await page.setViewportSize({ width, height: 900 })
  }
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

test('1440、1280、1024 三档记录普通、溢出和文字状态且无横向外溢', async () => {
  const { app, page } = await launchApp()
  const records: unknown[] = []
  for (const width of [1440, 1280, 1024, 1440]) {
    await resize(page, app, width)
    const metrics = await page.evaluate(() => {
      const strip = document.querySelector('.command-pinned')!.getBoundingClientRect()
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-toolbar-group]:not(.toolbar-collapsed) > button')]
      return {
        viewport: window.innerWidth,
        visible: buttons.map((button) => button.dataset.toolbarTrigger),
        clipped: buttons.filter((button) => {
          const bounds = button.getBoundingClientRect()
          const hit = document.elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2)
          return bounds.left < strip.left || bounds.right > strip.right || !button.contains(hit)
        }).map((button) => button.dataset.toolbarTrigger),
        collapsed: [...document.querySelectorAll<HTMLElement>('.toolbar-collapsed')].map((node) => node.dataset.toolbarGroup!),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    expect(metrics.viewport).toBe(width)
    expect(metrics.overflow).toBeLessThanOrEqual(0)
    expect(metrics.clipped).toEqual([])
    if (width === 1024) {
      // 顶栏只留图标后，默认布局在 1024 宽度全部放得下，不再有临时收起项。
      expect(metrics.visible).toEqual(DEFAULT_COMMAND_LAYOUT)
      expect(metrics.collapsed).toEqual([])
    } else expect(metrics.visible).toEqual(DEFAULT_COMMAND_LAYOUT)
    records.push({ shell: test.info().project.name, requestedWidth: width, ...metrics })
    if (records.length === 4) break
    await page.screenshot({ path: test.info().outputPath(`normal-${width}.png`) })
    const triggers = width === 1280 ? ['group.nmr', 'file.save', 'group.copy', 'group.arrange'] : ['group.nmr']
    for (const id of triggers) {
      const entry = page.locator(`[data-toolbar-trigger="${id}"]`)
      // 图标按钮不再带文字：可访问名保留组名，可见角标由 CSS 绘制。
      if (id === 'group.nmr') {
        await expect(entry).toHaveAccessibleName('NMR谱学预测')
        await expect(entry).toHaveText('')
      }
      await entry.click({ delay: 550 })
      const choices = page.locator('.command-pinned .toolbar-dropdown').getByRole('button')
      if (id === 'group.nmr') await expect(choices).toHaveCount(2)
      if (id === 'group.arrange') await expect(choices).toHaveCount(8)
      const hitOptions = await choices.evaluateAll((buttons) => buttons.map((button) => {
        const bounds = button.getBoundingClientRect()
        const hit = document.elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2)
        return bounds.left >= 0 && bounds.right <= window.innerWidth && button.contains(hit)
      }))
      expect(hitOptions.length).toBeGreaterThan(1)
      expect(hitOptions.every(Boolean)).toBe(true)
      await page.keyboard.press('Escape')
      await expect(entry).toBeFocused()
    }
    await page.getByTestId('mold-overflow').click()
    const popup = await page.locator('.more-commands').boundingBox()
    expect(popup).not.toBeNull()
    expect(popup!.x).toBeGreaterThanOrEqual(0)
    expect(popup!.x + popup!.width).toBeLessThanOrEqual(width)
    for (const id of metrics.collapsed) {
      const commands = id === 'group.arrange' ? page.locator('.more-commands [data-command-id^="arrange."]')
        : page.locator(`.more-commands [data-command-id="${id}"]`)
      await expect(commands.first()).toBeVisible()
    }
    await page.screenshot({ path: test.info().outputPath(`overflow-${width}.png`) })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('mold-overflow')).toBeFocused()

    await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 300, y: 220 } })
    await page.getByTestId('inline-text-editor').fill('H2O 标题')
    await expect(page.getByTestId('text-format-toolbar')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`text-${width}.png`) })
    await page.getByTestId('inline-text-editor').press('Escape')
  }
  await writeFile(test.info().outputPath(`viewport-${test.info().project.name}.json`), JSON.stringify(records, null, 2))
})
