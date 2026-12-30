import { nmrContent } from './helpers'
import { createHash } from 'node:crypto'
import { expect, test, type Locator } from '@playwright/test'
import { closeApps, launchApp, openNmr } from './helpers'
import { openStyleSettings, previewSvg } from './helpers/documentStyle'

test.afterEach(closeApps)

// 比较时在同一版本浏览器、同一字体环境各跑一次。保留路径、文字、坐标、样式和标识之间的引用。
async function drawing(name: string, target: Locator) {
  await expect(target).toBeVisible({ timeout: 45_000 })
  const result = await target.evaluate(async element => {
    await document.fonts.ready
    const image = element instanceof HTMLImageElement
    if (image) await element.decode()
    const svg = image
      ? new DOMParser().parseFromString(decodeURIComponent(element.src.slice(element.src.indexOf(',') + 1)), 'image/svg+xml').documentElement
      : element
    const rect = element.getBoundingClientRect()
    const styles = image ? [] : [...svg.querySelectorAll('path,text,tspan,circle,line,polygon')].map(child => {
      const css = getComputedStyle(child)
      return [css.fill, css.stroke, css.strokeWidth, css.opacity, css.font, css.visibility, css.display]
    })
    // 随机编号仅在该 SVG 内重命名，保留同一编号的全部引用和各原子、键的编号。
    let xml = svg.outerHTML
    const ids = [...svg.querySelectorAll('[id]')].map(node => node.id)
    for (const [i, id] of ids.entries()) {
      if (/^[0-9a-f-]{32,}$/i.test(id)) xml = xml.replaceAll(id, 'svg-id-' + i)
    }
    return { xml, styles, width: rect.width, height: rect.height, paths: svg.querySelectorAll('path').length }
  })
  expect(result.width).toBeGreaterThan(0)
  expect(result.height).toBeGreaterThan(0)
  expect(result.paths).toBeGreaterThan(0)
  const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex')
  const baseline = process.env.MOLDESIGN_DRAWING_BASELINE
  if (baseline) {
    const key = test.info().project.name + '/' + name
    expect(digest, key).toBe(JSON.parse(baseline)[key])
  }
  console.log('SVG', test.info().project.name, name, result.width, result.height, result.paths, digest)
}

test('四处结构图保持内容、尺寸、位置和样式', async () => {
  test.setTimeout(150_000)
  const { page } = await launchApp()
  page.setDefaultTimeout(15_000)
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await page.getByTestId('template-group-Rings').click()
  await drawing('template', page.getByTestId('template-select-official-218-benzene').locator('img'))
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const initial = await page.evaluate(() => window.ketcher!.getKet())
  const dialog = await openStyleSettings(page)
  await expect.poll(() => previewSvg(page).locator('path[data-bondid]').evaluateAll(nodes =>
    new Set(nodes.map(node => node.getAttribute('data-bondid'))).size)).toBe(2)
  await expect(previewSvg(page).locator('text').filter({ hasText: 'O' }).first()).toBeAttached()
  await drawing('settings', previewSvg(page))
  await dialog.getByTestId('close-window-button').click()

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^文件/ }).click()
  await page.locator('.menu-command-list [data-command-id="file.import"]').click()
  const input = page.getByRole('dialog', { name: '转化结构' })
  await input.getByLabel('输入格式').selectOption('SMILES')
  await input.getByLabel('结构文本').fill('CC(=O)O')
  await input.getByRole('button', { name: '导入', exact: true }).click()
  const preview = page.getByTestId('import-placement-preview')
  await page.mouse.move(520, 430)
  await drawing('import', preview.locator('svg').first())
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(initial)

  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const result = await openNmr(page, '1H')
  const structure = nmrContent(result).locator('.nmr-structure svg')
  await expect(structure.locator('[data-nmr-signal]').first()).toBeAttached({ timeout: 60_000 })
  await drawing('nmr', structure)
})
