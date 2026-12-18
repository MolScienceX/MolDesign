import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { closeApps, launchApp, selectEnglishForNextLaunch } from './helpers'

test.beforeEach(() => {
  test.skip(test.info().project.name.startsWith('web'), '独立结果窗依赖 Electron BrowserWindow，Web 工作区由属性和核磁视图用例覆盖')
})

test.afterEach(closeApps)

async function openC20(locale: 'zh-CN' | 'en') {
  let launched = await launchApp({ nativePropertiesWindow: true })
  if (locale === 'en') {
    await selectEnglishForNextLaunch(launched.page)
    await closeApps()
    launched = await launchApp({ nativePropertiesWindow: true })
  }
  const { app, page } = launched
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('C'.repeat(20)))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const next = app.waitForEvent('window', { timeout: 30_000 })
  await page.getByRole('button', { name: locale === 'en' ? 'Basic properties' : '基本属性', exact: true }).click()
  return { app, page, result: await next }
}

async function measure(app: Awaited<ReturnType<typeof openC20>>['app'], result: Awaited<ReturnType<typeof openC20>>['result'], width: number, height: number, label: string) {
  const handle = await app.browserWindow(result)
  await handle.evaluate((window, bounds) => window.setBounds({ ...window.getBounds(), ...bounds }), { width, height })
  await expect.poll(() => result.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width)
  await expect.poll(() => result.evaluate(() => window.innerHeight)).toBeLessThanOrEqual(height)
  const body = result.locator('.properties-native-body')
  await body.evaluate(element => { element.scrollTop = 0 })
  const chart = result.locator('.chemical-properties-result__chart-scroll')
  const chartRange = await chart.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }))
  let chartHorizontal = false
  if (chartRange.scroll > chartRange.client) {
    await chart.scrollIntoViewIfNeeded()
    const chartBox = await chart.boundingBox()
    if (!chartBox) throw new Error('缺少棒图区域')
    await result.mouse.move(chartBox.x + chartBox.width / 2, chartBox.y + chartBox.height / 2)
    await result.mouse.wheel(600, 0)
    await expect.poll(() => chart.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    chartHorizontal = true
    await chart.evaluate(element => { element.scrollLeft = 0 })
  }

  // Mouse over the first table row: wheel downward, then continue to the last row.
  const table = result.locator('.chemical-properties-result__table-scroll')
  const firstRow = table.locator('tbody tr').first()
  await firstRow.scrollIntoViewIfNeeded()
  await firstRow.hover()
  const wheelStart = await body.evaluate(element => element.scrollTop)
  await result.mouse.wheel(0, 8000)
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(wheelStart)
  await body.evaluate(element => { element.scrollTop = element.scrollHeight })

  const tableRange = await table.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }))
  if (tableRange.scroll > tableRange.client) await table.evaluate(element => { element.scrollLeft = element.scrollWidth })
  const record = await result.evaluate(() => {
    const bodyElement = document.querySelector<HTMLElement>('.properties-native-body')!
    const tablePane = document.querySelector<HTMLElement>('.chemical-properties-result__table-scroll')!
    const lastRow = document.querySelector<HTMLElement>('.chemical-properties-result__peaks tbody tr:last-child')!
    const lastCell = lastRow.querySelector<HTMLElement>('td:last-child')!
    const range = document.createRange()
    range.selectNodeContents(lastCell)
    const box = range.getBoundingClientRect()
    return {
      viewport: [innerWidth, innerHeight],
      bodyMin: [getComputedStyle(document.body).minWidth, getComputedStyle(document.body).minHeight],
      body: [bodyElement.clientWidth, bodyElement.clientHeight, bodyElement.scrollWidth, bodyElement.scrollHeight, bodyElement.scrollTop],
      table: [tablePane.clientWidth, tablePane.clientHeight, tablePane.scrollWidth, tablePane.scrollHeight, tablePane.scrollLeft],
      lastRowText: lastRow.innerText,
      lastValue: lastCell.textContent,
      lastBox: [box.left, box.top, box.right, box.bottom],
      lastFullyVisible: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
    }
  })
  await result.screenshot({ path: test.info().outputPath(label) })
  return { width, height, chartHorizontal, wheeled: true, ...record }
}

test('T04 size: C20 last isotope cell is reachable in default, narrow and short property windows', async () => {
  test.setTimeout(240_000)
  const { app, result } = await openC20('zh-CN')
  const rows: unknown[] = []
  for (const [width, height] of [[1100, 850], [760, 760], [620, 592], [460, 420], [420, 360]] as const) {
    rows.push(await measure(app, result, width, height, `props-${width}x${height}.png`))
  }
  await writeFile(test.info().outputPath('props-size.json'), JSON.stringify(rows, null, 2))
  for (const row of rows as Array<{ lastFullyVisible: boolean; lastValue: string; lastRowText: string }>) {
    expect(row.lastFullyVisible).toBe(true)
    expect(row.lastRowText).toContain('285.341638')
    expect(row.lastRowText).toContain('0.010736%')
    expect(row.lastValue).toContain('0.010736%')
  }
})

test('T04 size: English narrow window reaches the same C20 last row and g/mol header', async () => {
  test.setTimeout(180_000)
  const { app, page, result } = await openC20('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(result.locator('.chemical-properties-result__basic')).toContainText('C20 H42')
  await expect(result.locator('.chemical-properties-result__peaks thead')).toContainText('g/mol')
  for (const [width, height] of [[620, 592], [460, 420]] as const) {
    const row = await measure(app, result, width, height, `en-props-${width}x${height}.png`) as { lastFullyVisible: boolean; lastRowText: string; lastValue: string }
    expect(row.lastFullyVisible).toBe(true)
    expect(row.lastRowText).toContain('285.341638')
    expect(row.lastRowText).toContain('0.010736%')
    expect(row.lastValue).toContain('0.010736%')
  }
})
