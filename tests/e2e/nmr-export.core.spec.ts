import { nmrContent } from './helpers'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Download, type Page } from '@playwright/test'
import { closeApps, launchApp, nativeNmrWindowSnapshots, openNmr } from './helpers'

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })
test.afterEach(closeApps)

const openProtonNmr = async (page: Page): Promise<Page> => {
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmrPage = await openNmr(page, '1H')
  await expect(nmrPage.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(nmrPage).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  return nmrPage
}

/** 桌面 mock 保存框；Web 走应用内“保存文件”对话框并等真实下载。 */
async function captureExport(app: Awaited<ReturnType<typeof launchApp>>['app'], surface: Page, action: () => Promise<void>, targetPath: string, filename: string, expectText: string): Promise<string> {
  await surface.getByTestId('nmr-export-toggle').click()
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, targetPath)
    await action()
    await expect(surface.getByTestId('nmr-export-message')).toContainText(expectText)
    return targetPath
  }
  const downloadEvent = surface.waitForEvent('download')
  await action()
  const dialog = surface.getByRole('dialog', { name: '保存文件' })
  await expect(dialog).toBeVisible()
  await dialog.locator('input[name="filename"]').fill(filename)
  await dialog.getByRole('button', { name: '下载', exact: true }).click()
  const download: Download = await downloadEvent
  const filePath = await download.path()
  if (!filePath) throw new Error('Web 下载没有落盘')
  return filePath
}

test('导出 SVG：组合结构+谱图、内联样式、许可脚注，XML 可解析', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp()
  const nmr = await openProtonNmr(page)
  const target = path.resolve('test-results', 'nmr-export.svg')
  const filePath = await captureExport(app, nmr, () => nmr.getByTestId('nmr-export-svg').click(), target, 'nmr.svg', '已导出 SVG')
  const svg = await readFile(filePath, 'utf8')
  expect(svg.startsWith('<svg')).toBe(true)
  expect(svg).toContain('width="900"')
  expect(svg).toContain('<style>')
  expect(svg).toContain('.nmr-spectrum-line')
  expect(svg).toContain('Data: NMRShiftDB 2026-03 · nmrshiftdb2 Database License')
  // 结构与谱图两个子图，且结构子图有显式几何
  expect((svg.match(/<svg /g) ?? []).length).toBe(3)
  expect(svg).toContain('x="20" y="46" width="860" height="240"')
  expect(svg).not.toContain('nmr-peak active')
  expect(svg).not.toContain(':hover')
  // hover 高亮不得固化进导出（stroke-width 2.5 / font-weight 800 是 hover 态）
  expect(svg).not.toContain('stroke-width="2.5"')
  expect(svg).not.toContain('font-weight="800"')

  const parseError = await nmr.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
    return doc.querySelector('parsererror')?.textContent ?? ''
  }, svg)
  expect(parseError).toBe('')
})

test('导出 PNG：有效签名、物理尺寸，像素非空白', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp()
  const nmr = await openProtonNmr(page)
  const target = path.resolve('test-results', 'nmr-export.png')
  const filePath = await captureExport(app, nmr, () => nmr.getByTestId('nmr-export-png').click(), target, 'nmr.png', '已导出 PNG')
  const bytes = await readFile(filePath)
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(bytes.readUInt32BE(16)).toBe(1800)
  expect(bytes.readUInt32BE(20)).toBe(1544)
  expect(bytes.byteLength).toBeGreaterThan(4096)

  const stats = await nmr.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let nonWhite = 0
    const colors = new Set<string>()
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] < 250 || data[index + 1] < 250 || data[index + 2] < 250) nonWhite += 1
      colors.add(`${data[index]},${data[index + 1]},${data[index + 2]}`)
    }
    return { width: image.width, height: image.height, nonWhite, colors: colors.size }
  }, bytes.toString('base64'))
  expect(stats.width).toBe(1800)
  expect(stats.height).toBe(1544)
  expect(stats.nonWhite).toBeGreaterThan(1000)
  expect(stats.colors).toBeGreaterThan(3)
})

test('复制峰表：制表符分隔，含表头与位移 7.36', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  const nmr = await openProtonNmr(page)
  await nmr.getByTestId('nmr-copy-peaks').click()
  await expect(nmr.getByTestId('nmr-export-message')).toContainText('峰表已复制')
  const text = await page.evaluate(async () => {
    if (window.desktopApi?.readTextClipboard) return window.desktopApi.readTextClipboard()
    return navigator.clipboard.readText()
  })
  // 浏览器 execCommand 复制用 CRLF 且可能补尾换行，先归一化
  const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n')
  expect(lines[0]).toBe('序号\tδ (ppm)\t可信度\t匹配层\t样本数\t备注')
  expect(lines[1].split('\t')[1]).toBe('7.36')
})

test('取消保存对话框后零写入', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp()
  const nmr = await openProtonNmr(page)
  const target = path.resolve('test-results', 'nmr-export-cancelled.svg')
  if (app) {
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => ({ canceled: true, filePath: '', filterIndex: 1 })
    })
  }
  await nmr.getByTestId('nmr-export-toggle').click()
  await nmr.getByTestId('nmr-export-svg').click()
  await nmr.waitForTimeout(300)
  // 取消后不得写文件、不得显示“已导出”
  await expect(nmr.getByTestId('nmr-export-message')).toHaveCount(0)
  await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('主界面两核种入口：新窗读取当前结构，旧窗保留结构快照', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  const protonPage = await openProtonNmr(page)
  const proton = protonPage.getByTestId('nmr-modal')
  const originalStructure = await nmrContent(proton).locator('.nmr-structure svg').evaluate(svg => svg.outerHTML)
  await expect(proton.getByTestId('nmr-open-other')).toHaveCount(0)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const currentKet = await page.evaluate(() => window.ketcher!.getKet())
  const carbonPage = await openNmr(page, '13C')
  const carbon = carbonPage.getByTestId('nmr-modal')
  if (carbonPage !== page) {
    // B7-09B：桌面壳为两扇独立只读结果窗。
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(2)
  } else {
    await expect(page.locator('[data-nmr-window-id]')).toHaveCount(2)
    await expect(page.getByTestId('nmr-modal')).toHaveCount(1)
  }
  const carbonLabels = carbonPage === page ? nmrContent(page.locator('[data-nmr-nucleus="13C"]')).locator('.nmr-shift-label') : nmrContent(carbon).locator('.nmr-shift-label')
  await expect(carbonLabels).toHaveCount(2, { timeout: 60_000 })
  expect(await nmrContent(proton).locator('.nmr-structure svg').evaluate(svg => svg.outerHTML)).toBe(originalStructure)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(currentKet)
})
