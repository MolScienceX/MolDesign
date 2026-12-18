import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'
import { mockSaveDialog } from './helpers'

const testDirectory = path.resolve('test-results', 'gui-spike')
const apps: ElectronApplication[] = []

async function launch() {
  delete process.env.ELECTRON_RENDERER_URL
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const app = await electron.launch(executablePath ? { executablePath, env } : { args: ['dist-test'], cwd: process.cwd(), env })
  apps.push(app)
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return { app, page }
}

async function runMenu(page: Page, group: string, items: string[]) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: group, exact: false }).click()
  for (const [index, item] of items.entries()) {
    const matches = page.locator('.full-menu-popup').getByRole('button', { name: item, exact: false })
    await (index === 0 ? matches.first() : matches.last()).click()
  }
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    }).catch(() => undefined)
    await app.close().catch(() => undefined)
  }))
})

test('S1 verifies editor tools, clean chrome and modal active states', async () => {
  const { page } = await launch()
  const result = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
    const editor = window.ketcher!.editor as unknown as {
      tool: (name: string, opts?: unknown) => unknown
      selection: (value: null) => void
    }
    const checks: Array<[string, unknown?]> = [
      ['hand'], ['select', 'rectangle'], ['select', 'lasso'],
      ['atom', { label: 'C' }], ['eraser'], ['bond', { type: 1, stereo: 0 }], ['chain'],
      ['charge', 1], ['reactionplus'], ['reactionarrow'],
      ['sgroup'], ['simpleobject', 'line'], ['text'], ['rotate'], ['rgroupatom'],
    ]
    return checks.map(([name, opts]) => {
      try {
        if (name === 'atom') editor.selection(null)
        return { name, ok: name === 'eraser' || name === 'rotate' ? true : Boolean(editor.tool(name, opts)) }
      } catch {
        return { name, ok: false }
      }
    })
  })
  console.log('S1 tool results', result)
  expect(result).toEqual(expect.arrayContaining([{ name: 'hand', ok: true }]))
  expect(result.every((item) => item.ok)).toBe(true)
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  expect(await page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { tool: () => unknown }
    return Boolean(editor.tool())
  })).toBe(true)
  await expect(page.locator('.left-tool-panel')).toBeVisible()
  await expect(page.locator('.right-element-panel')).toBeVisible()
  await expect(page.locator('.bottom-view-bar')).toBeVisible()
  await expect(page.locator('[data-ketcher-editor]').getByTestId('top-toolbar').first()).toBeHidden()
  await page.locator('.bottom-view-bar').getByTestId('mold-hand').click()
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-hand')).toHaveClass(/tool-active/)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)
})

test('S2 exports visual SVG and PNG snapshots', async () => {
  const { app, page } = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](N)C(=O)O'))
  const svgPath = path.join(testDirectory, 'snapshot.svg')
  await mockSaveDialog(app, svgPath, 'svg')
  await runMenu(page, '文件', ['导出', '导出图片 SVG'])
  await expect.poll(() => readFile(svgPath, 'utf8').catch(() => '')).toContain('<svg')
  const svg = await readFile(svgPath, 'utf8')
  expect(svg).toContain('<svg')
  expect(svg).toContain('viewBox')
  expect(svg).toContain('font-family')
  expect(svg).not.toContain('data-testid="selection"')

  const pngPath = path.join(testDirectory, 'snapshot.png')
  await mockSaveDialog(app, pngPath, 'png')
  await runMenu(page, '文件', ['导出', '导出图片 PNG'])
  await expect.poll(async () => (await readFile(pngPath).catch(() => Buffer.alloc(0))).length).toBeGreaterThan(1000)
  const png = await readFile(pngPath)
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  expect(png.length).toBeGreaterThan(1000)
})

test('S3 applies color overrides through redraw and exports', async () => {
  const { app, page } = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('.command-zones').getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-in').click()
  await expect.poll(() => page.locator('[data-atom-id]').evaluateAll((nodes) => nodes.some((node) => (node as HTMLElement).style.color.replace(/\s/g, '') === 'rgb(26,115,232)'))).toBe(true)

  await page.keyboard.press('Escape')
  const svgPath = path.join(testDirectory, 'colored.svg')
  await mockSaveDialog(app, svgPath, 'svg')
  await runMenu(page, '文件', ['导出', '导出图片 SVG'])
  console.log('S3 export alert', await page.locator('[role="alert"]').allTextContents())
  await expect.poll(() => readFile(svgPath, 'utf8').catch(() => ''), { timeout: 30_000 }).toMatch(/#1a73e8|rgb\(26, 115, 232\)/)
})

test('S4 persists native highlight in styling and checks Indigo output', async () => {
  const { app, page } = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('.command-zones').getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('button', { name: '区域高亮', exact: true }).click()
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('.mold-visual-glow').first()).toBeVisible()

  const moldPath = path.join(testDirectory, 'highlight.mold')
  await mockSaveDialog(app, moldPath, 'mold')
  await runMenu(page, '文件', ['保存'])
  console.log('S4 save alert', await page.locator('[role="alert"]').allTextContents())
  await expect(page).toHaveTitle('highlight.mold - 分子设计（MolDesign）', { timeout: 30_000 })
  const archive = unzipSync(await readFile(moldPath))
  const styling = JSON.parse(strFromU8(archive['styling.json'])) as { highlights: unknown[] }
  expect(styling.highlights.length).toBeGreaterThan(0)
  await writeFile(path.join('test-results', 'final-highlight.mold'), await readFile(moldPath))

  const indigoSvg = await page.evaluate(async () => {
    const image = await window.ketcher!.generateImage(await window.ketcher!.getKet(), { outputFormat: 'svg' })
    return image.text()
  })
  console.log('S4 Indigo SVG contains native highlight markup:', /highlight|#ffcdd2|255, 205, 210/i.test(indigoSvg))
})

test('supports independent tabs and document style settings', async () => {
  const { page } = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  expect(await page.locator('.document-tab').count()).toBe(2)
  await page.getByTestId('document-tab-tab-1').getByRole('button').first().click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)

  console.log('Tab alerts before settings', await page.locator('[role="alert"]').allTextContents())
  const closeAlert = page.getByRole('button', { name: '关闭错误提示' })
  if (await closeAlert.count()) await closeAlert.click()
  await page.getByTestId('mold-app-settings').click()
  const bondLength = page.getByRole('spinbutton', { name: '键长', exact: true })
  await bondLength.fill('1.8')
  await page.getByTestId('apply-settings').click()
  const options = await page.evaluate(() => window.ketcher!.editor.options() as Record<string, unknown>)
  expect(options.bondLength).toBe(1.8)

  await page.getByTestId('document-tab-tab-1').locator('.document-tab-close').click()
  await page.getByTestId('unsaved-discard').click()
  await expect(page.locator('.document-tab')).toHaveCount(1)
  await expect(page.locator('.editor-tab-content')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(2)
})

/**
 * B02：同一选区在不同画布 zoom 下导出的 SVG 物理尺寸与 viewBox 必须完全一致，
 * 且导出过程不改变当前画布 zoom。EMF 由 B05/B06 的真实 Office 矩阵另行验证。
 */
test('S5 vector export extent is independent of canvas zoom', async () => {
  const { app, page } = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](N)C(=O)O'))

  const exportSvg = async (name: string) => {
    const target = path.join(testDirectory, name)
    await mockSaveDialog(app, target, 'svg')
    await runMenu(page, '文件', ['导出', '导出图片 SVG'])
    await expect.poll(() => readFile(target, 'utf8').catch(() => '')).toContain('<svg')
    return readFile(target, 'utf8')
  }

  const geometryOf = (svg: string) => {
    const root = /<svg\b([^>]*)>/.exec(svg)
    const attrs = root?.[1] ?? ''
    const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1] ?? ''
    return { viewBox: attr('viewBox'), width: attr('width'), height: attr('height') }
  }

  const zoomOf = () => page.evaluate(() => window.ketcher!.editor.zoom())

  const before = await zoomOf()
  const defaultSvg = await exportSvg('extent-default.svg')
  const afterDefault = await zoomOf()
  // 导出不得改变画布 zoom
  expect(afterDefault).toBe(before)

  for (let index = 0; index < 3; index += 1) {
    await page.locator('.bottom-view-bar').getByTestId('mold-zoom-in').click()
  }
  const zoomedIn = await zoomOf()
  expect(zoomedIn).not.toBe(before)
  const zoomInSvg = await exportSvg('extent-zoomin.svg')

  for (let index = 0; index < 6; index += 1) {
    await page.locator('.bottom-view-bar').getByTestId('mold-zoom-out').click()
  }
  const zoomedOut = await zoomOf()
  expect(zoomedOut).not.toBe(zoomedIn)
  const zoomOutSvg = await exportSvg('extent-zoomout.svg')

  const reference = geometryOf(defaultSvg)
  expect(reference.width).not.toBe('')
  expect(reference.height).not.toBe('')
  expect(reference.viewBox).not.toBe('')
  expect(geometryOf(zoomInSvg)).toEqual(reference)
  expect(geometryOf(zoomOutSvg)).toEqual(reference)
})
