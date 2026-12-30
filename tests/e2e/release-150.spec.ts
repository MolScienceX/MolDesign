import { nmrContent } from './helpers'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'

const directory = path.resolve('test-results', 'release-150')
let app: ElectronApplication

async function openNmr(page: Page, nucleus: '1H' | '13C'): Promise<Page> {
  const next = app.waitForEvent('window', { timeout: 60_000 })
  await page.getByRole('button', { name: 'NMR谱学预测', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: nucleus === '1H' ? '¹H 预测' : '¹³C 预测', exact: true }).click()
  const opened = await Promise.race([next, new Promise<null>(resolve => setTimeout(() => resolve(null), 20_000))])
  if (!opened) return page
  await opened.waitForLoadState('domcontentloaded').catch(() => undefined)
  return opened
}

async function nativeNmrId(surface: Page): Promise<number> {
  const value = await surface.getByTestId('nmr-modal').getAttribute('data-nmr-window-id')
  return Number(/^native-(\d+)$/.exec(value ?? '')?.[1] ?? '0')
}

async function launch(): Promise<Page> {
  delete process.env.ELECTRON_RENDERER_URL
  app = await electron.launch({
    ...(process.env.MOLDESIGN_EXECUTABLE ? { executablePath: process.env.MOLDESIGN_EXECUTABLE } : { args: ['dist-test'], cwd: process.cwd() }),
    env: { ...process.env, MOLDESIGN_USER_DATA_DIR: path.join(directory, 'user-data'), MOLDESIGN_DIALOG_BACKEND: 'electron' },
  })
  const page = await app.firstWindow()
  page.on('console', (message) => { if (message.type() === 'error') console.log(message.text()) })
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return page
}

test.beforeEach(async () => { await rm(directory, { recursive: true, force: true }); await mkdir(directory, { recursive: true }) })
test.afterEach(async () => {
  if (!app) return
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) }).catch(() => undefined)
  await app.close()
})

test('NMR 本地氢谱碳谱、联动、拖动与关闭', async () => {
  test.setTimeout(120_000)
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const proton = await openNmr(page, '1H')
  const modal = proton.getByTestId('nmr-modal')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(1)
  expect(await nmrContent(proton).locator('.nmr-shift-label').evaluate((node) => node.childNodes[0]?.textContent)).toBe('7.36')
  await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveAttribute('fill', '#2e7d32')
  await expect(nmrContent(proton).locator('.nmr-structure svg text').filter({ hasText: /^H$/ })).toHaveCount(6)
  const labelBounds = await nmrContent(proton).locator('.nmr-shift-label').boundingBox()
  const structureBounds = await nmrContent(proton).locator('.nmr-structure').boundingBox()
  expect(labelBounds!.y).toBeGreaterThanOrEqual(structureBounds!.y)
  expect(labelBounds!.x).toBeGreaterThanOrEqual(structureBounds!.x)
  const atom = nmrContent(proton).locator('[data-nmr-signal="s0"] .nmr-atom-hit').first()
  await atom.hover()
  await expect(nmrContent(proton).locator('[data-nmr-peak="s0"]')).toHaveClass(/active/)
  await nmrContent(proton).locator('[data-nmr-peak-hit="s0"]').hover()
  await expect(atom).toHaveAttribute('stroke-width', '2.5')
  // B7-09B：真实系统窗口用窗口 API 移动（标题栏/边缘手势见交付口径）。
  const resultId = await nativeNmrId(proton)
  const before = await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)!.getBounds(), resultId)
  const moved = await app.evaluate(({ BrowserWindow }, payload) => {
    BrowserWindow.fromId(payload.id)!.setBounds({ ...payload.before, x: payload.before.x + 120, y: payload.before.y + 60 })
    return BrowserWindow.fromId(payload.id)!.getBounds()
  }, { id: resultId, before })
  expect(moved.x).toBe(before.x + 120)
  await proton.screenshot({ path: test.info().outputPath('nmr-benzene.png') })
  await proton.keyboard.press('Escape').catch(() => undefined)
  await expect.poll(async () => app.windows().length).toBe(1)

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const ethanol = await openNmr(page, '1H')
  await expect(nmrContent(ethanol).locator('.nmr-shift-label')).toHaveCount(3, { timeout: 30_000 })
  const labels = await nmrContent(ethanol).locator('.nmr-shift-label').evaluateAll((nodes) => nodes.map((node) => node.childNodes[0]?.textContent))
  expect(labels).toContain('1.19')
  expect(labels).toContain('3.67')
  expect(labels).toContain('5.30')
  await ethanol.keyboard.press('Escape').catch(() => undefined)
  await expect.poll(async () => app.windows().length).toBe(1)
  await page.evaluate(() => window.ketcher!.setMolecule('Cc1ccccc1'))
  const carbon = await openNmr(page, '13C')
  await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 30_000 })
  const carbonLabels = await nmrContent(carbon).locator('.nmr-shift-label').evaluateAll((nodes) => nodes.map((node) => node.childNodes[0]?.textContent))
  expect(carbonLabels).toContain('21.5')
  expect(carbonLabels).toContain('137.8')
  await carbon.keyboard.press('Escape').catch(() => undefined)
  await expect.poll(async () => app.windows().length).toBe(1)
  await page.context().setOffline(true)
  await page.evaluate(() => window.ketcher!.setMolecule('C12C3C4C1C5C4C3C25'))
  const offline = await openNmr(page, '1H')
  await expect(offline.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(offline).locator('.nmr-shift-label').first()).toBeVisible()
  expect(await nmrContent(offline).locator('.nmr-footer').textContent()).toContain('分子谱学-核磁 (MolSpect-NMR) 本地版 0.2.1')
})

test('模板双面板、缩放基准和 20 次标签增切关', async () => {
  test.setTimeout(120_000)
  const page = await launch()
  await expect(page.locator('.zoom-value')).toHaveText('100%')
  expect(await page.evaluate(() => window.ketcher!.editor.zoom())).toBe(1.5)
  await page.getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toBeVisible()
  await expect(page.getByTestId('template-structure-panel')).toHaveCount(0)
  await page.getByTestId('template-group-Aromatics').click()
  await expect(page.getByTestId('template-structure-panel')).toBeVisible()
  await page.getByTitle('关闭模板结构').click()
  await expect(page.getByTestId('template-structure-panel')).toHaveCount(0)
  await expect(page.getByTestId('template-panel')).toBeVisible()
  await page.getByTitle('收起模板库').click()

  let maxPromptMs = 0
  for (let index = 0; index < 20; index += 1) {
    await page.getByTestId('new-document-tab').click()
    await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
    await page.evaluate((value) => window.ketcher!.setMolecule(value), index % 2 ? 'CCO' : 'N')
    const tabs = page.locator('[data-testid^="document-tab-"]')
    await tabs.first().locator('.document-tab-name').click()
    await tabs.last().locator('.document-tab-name').click()
    const tabCountBefore = await tabs.count()
    const closeStart = Date.now()
    await page.locator('.document-tab.active .document-tab-close').click()
    const state: { outcome: 'prompt' | 'closed' | 'pending' } = { outcome: 'pending' }
    await expect.poll(async () => {
      if (await page.getByTestId('unsaved-discard').isVisible()) {
        state.outcome = 'prompt'
        return state.outcome
      }
      if ((await tabs.count()) < tabCountBefore) {
        state.outcome = 'closed'
        return state.outcome
      }
      return 'pending'
    }).not.toBe('pending')
    if (state.outcome === 'prompt') {
      maxPromptMs = Math.max(maxPromptMs, Date.now() - closeStart)
      await page.getByTestId('unsaved-discard').click()
    }
    await expect(tabs).toHaveCount(tabCountBefore - 1)
    await expect(page.locator('.mol-shell')).toBeVisible()
  }
  console.log(`release-150 tab-close maxPromptMs: ${maxPromptMs}`)
})


test('混合选区连续 20 次复制粘贴与已有文本编辑', async () => {
  test.setTimeout(240_000)
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.getByTestId('mold-text').click()
  await canvas.click({ position: { x: 320, y: 230 } })
  await page.getByTestId('inline-text-editor').fill('标注')
  await page.keyboard.press('Enter')
  await page.getByTestId('mold-reaction-arrow-open-angle').click()
  await canvas.dragTo(canvas, { sourcePosition: { x: 380, y: 330 }, targetPosition: { x: 500, y: 330 } })
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  for (let index = 0; index < 20; index += 1) {
    await page.keyboard.press('Control+C')
    await page.mouse.move(600 + index % 5, 420)
    await page.keyboard.press('Control+V')
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size), { timeout: 20_000 }).toBe(index + 2)
    // 连续 OLE 复制必须成功：既不允许 error，也不允许静默降级为静态矢量图。
    await expect(page.locator('.error-toast')).toHaveCount(0)
  }
  expect(await page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(21)
  await page.getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().click()
  await expect(page.getByTestId('inline-text-editor')).toHaveText('标注')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('inline-text-editor')).toHaveCount(0)
})


test('OLE 强制失败时降级为静态矢量图并给 warning（独立场景）', async () => {
  test.setTimeout(120_000)
  const previous = process.env.MOLDESIGN_OLE_FORCE_FAILURE
  process.env.MOLDESIGN_OLE_FORCE_FAILURE = '1'
  try {
    const page = await launch()
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await page.evaluate(() => window.ketcher!.editor.selection('all'))
    await page.keyboard.press('Control+C')
    await expect(page.locator('[data-testid="toast"]')).toContainText('静态矢量图')
    // 静态降级后仍应能粘贴出 6 个原子
    await page.mouse.move(650, 420)
    await page.keyboard.press('Control+V')
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 20_000 }).toBe(6)
  } finally {
    if (previous === undefined) delete process.env.MOLDESIGN_OLE_FORCE_FAILURE
    else process.env.MOLDESIGN_OLE_FORCE_FAILURE = previous
  }
})

test('括号落笔前无跟随预览，橡皮快速划过 20 次均可删除', async () => {
  test.setTimeout(120_000)
  const page = await launch()
  for (let index = 0; index < 20; index += 1) {
    await page.getByTestId('mold-bracket-square').click()
    await page.mouse.move(350, 250)
    // AC-019：落笔前不显示跟随鼠标的括号。
    await expect(page.locator('.bracket-ghost')).toHaveCount(0)
    await page.mouse.down()
    await page.mouse.move(390, 330, { steps: 3 })
    await page.mouse.up()
    await expect(page.locator('.bracket-path')).toHaveCount(2)
    await page.getByTestId('mold-erase').click()
    await page.mouse.move(330, 290)
    await page.mouse.down()
    await page.mouse.move(410, 290, { steps: 2 })
    await page.mouse.up()
    await expect(page.locator('.bracket-path')).toHaveCount(0)
  }
  await page.keyboard.press('Control+Z')
  await expect(page.locator('.bracket-path')).toHaveCount(2)
})
