import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { openFile, saveMold } from './helpers/documentStyle'
import { closeApps, launchApp, mockSaveDialog, saveThroughToolbar } from './helpers'

test.afterEach(closeApps)

const openTemplateLibrary = async (page: import('@playwright/test').Page) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toBeVisible()
}

test('模板显示中文名且结果网格整体居中', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)
  await page.getByTestId('template-group-Rings').click()
  const benzene = page.getByTestId('template-select-official-218-benzene')
  await expect(benzene).toBeVisible()
  await expect(benzene).toContainText('苯')
  await expect(page.getByTestId('template-group-Aromatics')).toContainText('芳香族')

  const layout = await page.locator('.template-grid').evaluate((element) => {
    const style = getComputedStyle(element)
    const card = element.querySelector('.template-card') as HTMLElement | null
    return {
      display: style.display,
      justify: style.justifyContent,
      wrap: style.flexWrap,
      cardWidth: card ? card.getBoundingClientRect().width : 0,
    }
  })
  expect(layout.display).toBe('flex')
  expect(layout.justify).toBe('center')
  expect(layout.wrap).toBe('wrap')
  expect(layout.cardWidth).toBeLessThanOrEqual(181)
})

test('未选分类直接搜索也能跨全库出结果并插入', async () => {
  const { app, page } = await launchApp()
  await openTemplateLibrary(page)
  await page.getByTestId('template-search').fill('苯')
  const structure = page.getByTestId('template-structure-panel')
  await expect(structure).toBeVisible()
  await expect(structure).toContainText('搜索结果')
  const benzene = page.getByTestId('template-select-official-218-benzene')
  await expect(benzene).toBeVisible()
  await benzene.click()
  // select 完成（卡片进入选中态）后工具已切到模板放置，再点画布落位
  await expect(benzene).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 760, y: 520 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 15_000 }).toBe(6)
  if (app) {
    const recent = await page.evaluate(() => window.desktopApi.getRecentTemplates())
    expect(recent[0]).toBe('official-218-benzene')
  }
})

test('插入后出现最近使用分组，搜索清空恢复分类', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)
  await page.getByTestId('template-group-Rings').click()
  await page.getByTestId('template-select-official-218-benzene').click()
  await expect(page.getByTestId('template-group-recent')).toBeVisible()
  await page.getByTestId('template-group-recent').click()
  await expect(page.getByTestId('template-select-official-218-benzene')).toBeVisible()
  await page.getByTestId('template-search').fill('葡萄糖')
  await expect(page.getByTestId('template-structure-panel')).toContainText('搜索结果')
  await page.getByTestId('template-search').fill('')
  await page.getByTestId('template-group-Rings').click()
  await expect(page.locator('.template-structure-panel')).toContainText('环烷烃')
})

test('键盘检索、无结果保护、最近项和 Esc 回焦', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)
  const search = page.getByTestId('template-search')
  await expect(search).toBeFocused()
  await search.fill('不存在的模板xyz')
  await search.press('ArrowDown')
  await search.press('Enter')
  await expect(page.locator('[data-template-selected="true"]')).toHaveCount(0)
  await search.fill('甲基')
  await search.press('Enter')
  await expect(page.getByTestId('template-select-group-me')).toHaveAttribute('data-template-selected', 'true')
  await search.press('Escape')
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await expect(page.locator('.left-tool-panel').getByTestId('mold-template-lib')).toBeFocused()
  await openTemplateLibrary(page)
  await expect(page.getByTestId('template-group-recent')).toHaveClass(/active/)
  await expect(page.getByTestId('template-select-group-me')).toBeVisible()
})

test('输入法组合期间 Enter 不放置模板，方向键移动当前结果', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)
  const search = page.getByTestId('template-search')
  await search.fill('苯')
  const first = page.locator('[data-template-active="true"]')
  const initialId = await first.getAttribute('data-testid')
  await search.press('ArrowDown')
  const nextId = await page.locator('[data-template-active="true"]').getAttribute('data-testid')
  expect(nextId).not.toBe(initialId)
  await search.evaluate((node) => {
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
  })
  await expect(page.locator('[data-template-selected="true"]')).toHaveCount(0)
  await search.evaluate((node) => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })))
  await search.press('Enter')
  await expect(page.locator(`[data-testid="${nextId}"]`)).toHaveAttribute('data-template-selected', 'true')
})

test('无命中时给出提示', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)
  await page.getByTestId('template-search').fill('不存在的模板xyz')
  await expect(page.getByTestId('template-structure-panel')).toContainText('没有匹配的模板')
})

/** 预览图在卡片内的左右留白（CSS px）：卡片边缘到最左可见笔画、最右可见笔画到卡片边缘。 */
async function previewPadding(page: import('@playwright/test').Page, group: string): Promise<Array<{ label: string; left: number; right: number }>> {
  await page.getByTestId(`template-group-${group}`).click()
  const cards = page.locator('.template-structure-panel .template-card')
  await expect(cards.first()).toBeVisible()
  const count = await cards.count()
  await page.waitForFunction((expected) => document.querySelectorAll('.template-structure-panel .template-card img').length >= expected, count, { timeout: 60_000 })
  return cards.evaluateAll((nodes) => nodes.map((card) => {
    const img = card.querySelector('img') as HTMLImageElement | null
    if (!img) throw new Error('模板卡片缺少预览图')
    const cardBox = card.getBoundingClientRect()
    const imgBox = img.getBoundingClientRect()
    // 两倍采样后再折算回 CSS px，减少细笔画在低分辨率栅格化时丢失。
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(imgBox.width * scale)
    canvas.height = Math.round(imgBox.height * scale)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法创建预览取样画布')
    context.drawImage(img, 0, 0, canvas.width, canvas.height)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let minX = canvas.width
    let maxX = -1
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        if (pixels[(y * canvas.width + x) * 4 + 3] > 32) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
        }
      }
    }
    if (maxX < 0) throw new Error('预览图没有可见笔画')
    const label = card.querySelector('[data-testid^="template-select-"]')?.getAttribute('data-testid') ?? 'unknown'
    return {
      label,
      left: (imgBox.left - cardBox.left) + minX / scale,
      right: (cardBox.right - imgBox.right) + (canvas.width - 1 - maxX) / scale,
    }
  }))
}

/** 预览 SVG 的 viewBox 必须比可见内容四周多留出余量，端部标签才不会被裁掉。 */
async function previewCropPadding(page: import('@playwright/test').Page, testId: string): Promise<{ left: number; right: number; top: number; bottom: number }> {
  return page.evaluate((id) => {
    const img = document.querySelector(`[data-testid="${id}"] img`) as HTMLImageElement | null
    if (!img) throw new Error(`模板 ${id} 缺少预览图`)
    const source = decodeURIComponent(img.src.split(',').slice(1).join(','))
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-10000px;top:0;width:180px;height:90px;'
    host.innerHTML = source
    document.body.append(host)
    const svg = host.querySelector('svg')
    if (!svg) throw new Error(`模板 ${id} 的预览不是 SVG`)
    const box = svg.getBBox()
    const [x, y, width, height] = (svg.getAttribute('viewBox') ?? '').split(/\s+/).map(Number)
    host.remove()
    return {
      left: box.x - x,
      right: (x + width) - (box.x + box.width),
      top: box.y - y,
      bottom: (y + height) - (box.y + box.height),
    }
  }, testId)
}

test('模板卡片内的结构预览左右留白对称，端部标签在裁切范围内', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)

  const rows = [
    ...await previewPadding(page, 'Rings'),
    ...await previewPadding(page, 'Aromatics'),
    ...await previewPadding(page, 'D-Sugars'),
  ]
  expect(rows.length).toBeGreaterThan(40)
  for (const row of rows) {
    // 取整容差：两倍采样折算后允许每侧 1 px 的栅格化误差。
    expect(Math.abs(row.left - row.right), `${row.label} 的预览左右留白不对称：左 ${row.left.toFixed(1)} / 右 ${row.right.toFixed(1)} px`).toBeLessThanOrEqual(2)
  }

  // 端部标签：裁切范围在可见内容四周至少留 2 个模型单位。
  for (const id of ['official-218-benzene', 'official-143-d-glucose', 'official-27-anthracene']) {
    await page.getByTestId('template-group-' + (id === 'official-27-anthracene' ? 'Aromatics' : id === 'official-143-d-glucose' ? 'D-Sugars' : 'Rings')).click()
    const padding = await previewCropPadding(page, `template-select-${id}`)
    for (const [side, value] of Object.entries(padding)) {
      expect(value, `${id} 的裁切在${side}侧没有留出标签余量`).toBeGreaterThanOrEqual(2)
    }
  }
})

interface ClassicPreviewSample {
  id: string
  group: string
  name: string
}

interface ClassicPreviewMetrics {
  name: string
  bondCss: number
  ink: { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number }
  padding: { left: number; right: number }
  textCount: number
  rotatedTexts: number
}

const classicSamples: ClassicPreviewSample[] = [
  { id: 'official-227-ring3', group: 'Rings', name: 'ring3' },
  { id: 'official-218-benzene', group: 'Rings', name: 'benzene' },
  { id: 'official-27-anthracene', group: 'Aromatics', name: 'anthracene' },
  { id: 'official-143-d-glucose', group: 'D-Sugars', name: 'glucose' },
]

/** 按实际显示比例（viewBox 与 144×72 图片区）把预览里的普通键换算成 CSS px，并量可见像素边界。 */
async function measureClassicPreview(page: import('@playwright/test').Page, sample: ClassicPreviewSample): Promise<ClassicPreviewMetrics> {
  const card = page.getByTestId(`template-select-${sample.id}`)
  await card.waitFor()
  const handle = await card.elementHandle()
  await page.waitForFunction((element) => {
    const img = element.querySelector('img')
    return Boolean(img && img.complete && img.naturalWidth > 0)
  }, handle)
  return card.evaluate((node, name) => {
    const img = node.querySelector('img') as HTMLImageElement
    const cardBox = node.getBoundingClientRect()
    const imgBox = img.getBoundingClientRect()
    const svgText = decodeURIComponent(img.src.split(',').slice(1).join(','))
    const parsed = new DOMParser().parseFromString(svgText, 'image/svg+xml')
    const viewBox = (parsed.documentElement.getAttribute('viewBox') ?? '').split(/\s+/).map(Number)
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-10000px;top:0;'
    host.innerHTML = svgText
    document.body.append(host)
    const inline = host.querySelector('svg')!
    const lengths: number[] = []
    for (const element of inline.querySelectorAll('path')) {
      const d = (element.getAttribute('d') ?? '').replace(/\s+/g, '')
      if (!/^M[^A-Za-z]*L[^A-Za-z]*$/.test(d)) continue
      const length = element.getTotalLength()
      if (length > 0) lengths.push(length)
    }
    const texts = [...inline.querySelectorAll('text')]
    const rotatedTexts = texts.filter((element) => /rotate\(/.test(element.getAttribute('transform') ?? '')).length
    host.remove()
    lengths.sort((a, b) => a - b)
    const bondUser = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0
    const scale = Math.min(imgBox.width / (viewBox[2] || 1), imgBox.height / (viewBox[3] || 1))
    const canvas = document.createElement('canvas')
    const width = Math.max(1, Math.round(imgBox.width))
    const height = Math.max(1, Math.round(imgBox.height))
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法创建预览取样画布')
    context.drawImage(img, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height).data
    let minX = width
    let maxX = -1
    let minY = height
    let maxY = -1
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] > 32) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    return {
      name,
      bondCss: bondUser * scale,
      ink: { minX, maxX, minY, maxY, width: maxX - minX + 1, height: maxY - minY + 1 },
      padding: {
        left: (imgBox.left - cardBox.left) + minX,
        right: (cardBox.right - imgBox.right) + (width - 1 - maxX),
      },
      textCount: texts.length,
      rotatedTexts,
    }
  }, sample.name)
}

test('常见模板预览统一键长，开链葡萄糖横放且文字正向', async () => {
  const { page } = await launchApp()
  await openTemplateLibrary(page)
  const rows: ClassicPreviewMetrics[] = []
  let currentGroup = ''
  for (const sample of classicSamples) {
    if (currentGroup !== sample.group) {
      await page.getByTestId(`template-group-${sample.group}`).click()
      currentGroup = sample.group
    }
    rows.push(await measureClassicPreview(page, sample))
  }
  const byName = new Map(rows.map((row) => [row.name, row]))
  const ring3 = byName.get('ring3')!
  const benzene = byName.get('benzene')!
  const anthracene = byName.get('anthracene')!
  const glucose = byName.get('glucose')!

  // 常见结构共用约 27 CSS px 的预览键长；三元环与苯接近。
  for (const row of [ring3, benzene, anthracene]) {
    expect(Math.abs(row.bondCss - 27), `${row.name} 的预览键长应接近 27 px，实际 ${row.bondCss.toFixed(1)}`).toBeLessThanOrEqual(1.5)
  }
  expect(Math.abs(ring3.bondCss - benzene.bondCss)).toBeLessThanOrEqual(2)

  // 葡萄糖横放：可见宽度大于高度；放不下 27 px 时等比缩小。
  expect(glucose.ink.width).toBeGreaterThan(glucose.ink.height)
  expect(glucose.ink.width).toBeGreaterThan(100)
  expect(glucose.bondCss).toBeGreaterThan(18)
  expect(glucose.bondCss).toBeLessThanOrEqual(27)

  for (const row of rows) {
    // 文字不随预览旋转；可见内容完整落在图片区内，左右留白对称。
    expect(row.rotatedTexts, `${row.name} 的文字被旋转`).toBe(0)
    expect(row.ink.minX).toBeGreaterThan(0)
    expect(row.ink.maxX).toBeLessThan(143)
    expect(row.ink.minY).toBeGreaterThanOrEqual(0)
    expect(row.ink.maxY).toBeLessThan(71)
    expect(Math.abs(row.padding.left - row.padding.right), `${row.name} 左右留白不对称`).toBeLessThanOrEqual(2)
  }
})

interface PlacedGlucose {
  atoms: number
  bonds: number
  stereoBonds: number
  doubleBonds: number
  width: number
  height: number
  aspect: number
}

const readPlacedGlucose = (page: import('@playwright/test').Page): Promise<PlacedGlucose> => page.evaluate(() => {
  const struct = window.ketcher!.editor.struct()
  const atoms = [...struct.atoms.values()].map((atom) => ({ x: atom.pp.x, y: atom.pp.y }))
  const bonds = [...struct.bonds.values()].map((bond) => ({ type: bond.type, stereo: bond.stereo }))
  const xs = atoms.map((atom) => atom.x)
  const ys = atoms.map((atom) => atom.y)
  const width = Math.max(...xs) - Math.min(...xs)
  const height = Math.max(...ys) - Math.min(...ys)
  return {
    atoms: atoms.length,
    bonds: bonds.length,
    stereoBonds: bonds.filter((bond) => bond.stereo !== 0).length,
    doubleBonds: bonds.filter((bond) => bond.type === 2).length,
    width,
    height,
    aspect: height / width,
  }
})

const fileMenuCommand = async (page: import('@playwright/test').Page, name: RegExp) => {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

test('预览横放不改变放入画布的葡萄糖结构、方向与尺寸，保存重开仍一致', async () => {
  const { app, page } = await launchApp()
  await openTemplateLibrary(page)
  await page.getByTestId('template-search').fill('葡萄糖')
  const card = page.getByTestId('template-select-official-143-d-glucose')
  await expect(card).toBeVisible()
  await card.click()
  await expect(card).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
  await expect(page.getByTestId('template-group-recent')).toBeVisible()

  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 760, y: 520 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 15_000 }).toBe(12)
  const placed = await readPlacedGlucose(page)
  // 源模板 V2000：12 原子、11 键（10 单 1 双）、4 个立体键，竖向（高/宽 2.239）。
  expect(placed).toMatchObject({ atoms: 12, bonds: 11, stereoBonds: 4, doubleBonds: 1 })
  expect(placed.height).toBeGreaterThan(placed.width)
  expect(placed.aspect).toBeGreaterThan(2.0)
  expect(placed.aspect).toBeLessThan(2.5)

  const target = path.resolve('test-results', 'glucose-preview-placement.mold')
  const download = app ? undefined : page.waitForEvent('download')
  if (app) await mockSaveDialog(app, target, 'mold')
  await saveThroughToolbar(page)
  let saved = target
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[name="filename"]').fill('glucose-preview-placement.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    saved = (await (await download!).path())!
  }
  await expect(page).toHaveTitle('glucose-preview-placement.mold - 分子设计（MolDesign）')
  const savedBytes = await readFile(saved)

  await page.locator('.document-tab.active .document-tab-close').click()
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, target)
  }
  const chooser = app ? undefined : page.waitForEvent('filechooser')
  await fileMenuCommand(page, /^打开/)
  if (chooser) await (await chooser).setFiles({ name: 'glucose-preview-placement.mold', mimeType: 'application/octet-stream', buffer: savedBytes })
  await expect(page).toHaveTitle('glucose-preview-placement.mold - 分子设计（MolDesign）')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 15_000 }).toBe(12)
  const reopened = await readPlacedGlucose(page)
  expect(reopened).toMatchObject({ atoms: 12, bonds: 11, stereoBonds: 4, doubleBonds: 1 })
  expect(reopened.height).toBeGreaterThan(reopened.width)
  expect(Math.abs(reopened.aspect - placed.aspect)).toBeLessThan(0.05)
})

test('结构模板落图保留连接和价态检查，鸟嘌呤和冠醚使用等长标准键', async ({}, info) => {
  const { page, app } = await launchApp()
  for (const [index, [query, id, count]] of ([
    ['Guanine', '208-guanine', 11], ['14-Crown-4', '106-14-crown-4', 25], ['12-Crown-4', '104-12-crown-4', 37],
  ] as const).entries()) {
    if (!(await page.getByTestId('template-panel').isVisible())) await openTemplateLibrary(page)
    await page.getByTestId('template-search').fill(query)
    const card = page.getByTestId('template-select-official-' + id)
    await card.click()
    await expect(card).toHaveAttribute('data-template-selected', 'true')
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 620 + index * 205, y: 310 } })
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(count)
  }
  const measure = () => page.evaluate(() => {
    const { atoms, bonds } = window.ketcher!.editor.struct()
    return {
      invalid: Array.from(atoms.values()).filter(atom => atom.badConn).length,
      lengths: Array.from(bonds.values(), bond => {
        const a = atoms.get(bond.begin)!.pp
        const b = atoms.get(bond.end)!.pp
        return Math.hypot(a.x - b.x, a.y - b.y)
      }),
    }
  })
  const verify = async () => {
    const mol = await measure()
    expect(mol.invalid).toBe(0)
    expect(mol.lengths).toHaveLength(38)
    for (const length of mol.lengths) expect(length).toBeCloseTo(1, 3)
  }
  await verify()
  await page.keyboard.press('Escape')
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.mouse.click(545, 240)
  await page.screenshot({ path: info.outputPath('templates-unit-bonds.png') })
  const file = info.outputPath('templates-unit-bonds.mold')
  await saveMold(page, app, file)
  await page.locator('.document-tab.active .document-tab-close').click()
  await openFile(page, app, file)
  await verify()
})
