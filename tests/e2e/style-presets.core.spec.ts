import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeApps, launchApp, waitForTabEditor, continueFromSavedCopy } from './helpers'
import {
  VERIFICATION_KET,
  exportSvg,
  measureCanvas,
  measurePreviewAtFullSize,
  measureSvgFile,
  metricsOf,
  openStyleSettings,
  saveMold,
} from './helpers/documentStyle'

test.afterEach(closeApps)

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
if (!process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE && existsSync(EDGE)) {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE = EDGE
}

const evidenceDirectory = process.env.STYLE_EVIDENCE_DIR
async function evidence(name: string, body: string | Buffer): Promise<void> {
  if (!evidenceDirectory) return
  await mkdir(evidenceDirectory, { recursive: true })
  await writeFile(path.join(evidenceDirectory, name), body)
}

const scale = (page: Page) => page.evaluate(() => window.ketcher!.editor.render.options.microModeScale)

async function unitPx(dialog: Locator, name: string): Promise<void> {
  await dialog.getByRole('combobox', { name }).selectOption('px')
}

test('同页分区：化学键、立体标记、文本、基础图形、预设与实时预览', async () => {
  const { app, page } = await launchApp()
  const dialog = await openStyleSettings(page)
  await evidence('style-same-page-zh.png', await page.screenshot())
  if (app) {
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      window?.unmaximize()
      window?.setSize(1024, 700)
    })
    await page.waitForTimeout(400)
  }
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  for (const heading of ['化学键', '箭头', '立体标记', '文本', '基础图形', '预设']) {
    await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
  await expect(dialog.getByTestId('style-preview-canvas').locator('svg')).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: '楔键宽度', exact: true })).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: '虚楔间距', exact: true })).toBeVisible()
  await expect(dialog.getByTestId('apply-settings')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeVisible()
  const overflow = await dialog.evaluate((node) => {
    const form = node.querySelector('.settings-form') as HTMLElement
    const preview = node.querySelector('.settings-preview') as HTMLElement
    return {
      formOverflow: form.scrollWidth - form.clientWidth,
      previewRight: preview.getBoundingClientRect().right,
      dialogRight: node.getBoundingClientRect().right,
    }
  })
  expect(overflow.formOverflow).toBeLessThanOrEqual(0)
  expect(overflow.previewRight).toBeLessThanOrEqual(overflow.dialogRight + 1)

  // 旧「预设」直达入口仍可到达同一页。
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '预设', exact: true }).click()
  const direct = page.getByRole('dialog', { name: '样式设计' })
  await expect(direct.getByRole('tablist')).toHaveCount(0)
  await expect(direct.getByRole('heading', { name: '预设', exact: true })).toBeVisible()
  const footer = await direct.evaluate((node) => {
    const apply = node.querySelector('[data-testid="apply-settings"]')!.getBoundingClientRect()
    const cancel = [...node.querySelectorAll('footer button')].find((button) => button.textContent === '取消')!.getBoundingClientRect()
    return { applyBottom: apply.bottom, cancelBottom: cancel.bottom, viewport: window.innerHeight }
  })
  expect(footer.applyBottom).toBeLessThanOrEqual(footer.viewport)
  expect(footer.cancelBottom).toBeLessThanOrEqual(footer.viewport)
  await evidence('style-small-window-1024.png', await page.screenshot())
})

test('自定义预设 A/B：载入复原、删除 A 后重启 B 保留、内置项不可删', async () => {
  test.skip(!test.info().project.name.startsWith('electron'), '重启与用户数据只在桌面壳验证')
  const { page } = await launchApp()
  let dialog = await openStyleSettings(page)
  const length = dialog.getByRole('spinbutton', { name: '键长', exact: true })
  await unitPx(dialog, '键长单位')
  await length.fill('30')
  await dialog.getByRole('spinbutton', { name: '键线宽', exact: true }).fill('3')
  await dialog.getByRole('spinbutton', { name: '键间距（键长 %）', exact: true }).fill('22')
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('预设A')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设A' })).toHaveCount(1)

  await length.fill('40')
  await dialog.getByRole('spinbutton', { name: '键间距（键长 %）', exact: true }).fill('18')
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('预设B')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设B' })).toHaveCount(1)

  await length.fill('55')
  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption({ label: '预设A' })
  await dialog.getByRole('button', { name: '载入', exact: true }).click()
  await expect(length).toHaveValue('30')
  await expect(dialog.getByRole('spinbutton', { name: '键线宽', exact: true })).toHaveValue('3')
  await expect(dialog.getByRole('spinbutton', { name: '键间距（键长 %）', exact: true })).toHaveValue('22')

  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption({ label: '预设B' })
  await dialog.getByRole('button', { name: '载入', exact: true }).click()
  await expect(length).toHaveValue('40')

  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption({ label: '预设A' })
  await expect(dialog.getByRole('button', { name: '删除预设', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '删除预设', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设A' })).toHaveCount(0)
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设B' })).toHaveCount(1)

  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption('default')
  await expect(dialog.getByRole('button', { name: '删除预设', exact: true })).toBeDisabled()
  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption('acs-1996')
  await expect(dialog.getByRole('button', { name: '删除预设', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()

  await closeApps()
  const relaunched = await launchApp()
  dialog = await openStyleSettings(relaunched.page)
  const options = dialog.getByRole('combobox', { name: '选择预设' }).locator('option')
  await expect(options.filter({ hasText: '预设A' })).toHaveCount(0)
  await expect(options.filter({ hasText: '预设B' })).toHaveCount(1)
  await dialog.getByRole('combobox', { name: '选择预设' }).selectOption({ label: '预设B' })
  await dialog.getByRole('button', { name: '载入', exact: true }).click()
  await expect(dialog.getByRole('spinbutton', { name: '键长', exact: true })).toHaveValue('40')
  await evidence('preset-persistence.json', JSON.stringify({ deleted: '预设A', kept: '预设B', bondLength: 40 }, null, 2))
})

test('A/B 图稿：预览只改草稿，取消保留，应用只写目标稿，切稿后拒绝迟到应用', async () => {
  const { app, page } = await launchApp()
  const target = test.info().outputPath('style-a.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await saveMold(page, app, target)
  await continueFromSavedCopy(page, target)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  const aBytes = await readFile(target)
  const aScale = await scale(page)

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCN'))
  const bScale = await scale(page)

  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  let dialog = await openStyleSettings(page)
  const length = dialog.getByRole('spinbutton', { name: '键长', exact: true })
  await unitPx(dialog, '键长单位')
  const beforePreview = metricsOf(await measurePreviewAtFullSize(page))
  await length.fill('33')
  await expect.poll(async () => metricsOf(await measurePreviewAtFullSize(page)).bondLength).not.toBe(beforePreview.bondLength)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect.poll(async () => scale(page)).toBe(aScale)
  expect((await readFile(target)).equals(aBytes), '取消后磁盘原件不变').toBe(true)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')

  dialog = await openStyleSettings(page)
  await unitPx(dialog, '键长单位')
  await dialog.getByRole('spinbutton', { name: '键长', exact: true }).fill('35')
  await dialog.getByTestId('apply-settings').click()
  await expect.poll(async () => scale(page)).toBe(35)
  expect((await readFile(target)).equals(aBytes), '未保存时磁盘原件不变').toBe(true)
  await page.locator('.document-tab-name').nth(1).click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await expect.poll(async () => scale(page)).toBe(bScale)

  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  dialog = await openStyleSettings(page)
  await unitPx(dialog, '键长单位')
  await dialog.getByRole('spinbutton', { name: '键长', exact: true }).fill('20')
  // 模态窗挡住标题栏，但真实用户可经窗口菜单/快捷键切稿；这里直接触发第二个标签的 React 入口。
  await page.evaluate(() => {
    (document.querySelectorAll<HTMLButtonElement>('.document-tab-name')[1]).click()
  })
  await expect(page.locator('.document-tab').nth(1)).toHaveClass(/active/)
  await dialog.getByTestId('apply-settings').click()
  await expect(dialog.getByTestId('style-target-error')).toContainText('图稿已切换或关闭')
  await expect.poll(async () => scale(page)).toBe(bScale)
  await evidence('style-ab-protection.json', JSON.stringify({ aBefore: aScale, bBefore: bScale, aAfter: 35, bAfter: bScale, aBytes: aBytes.length, target: 'style-a.mold' }, null, 2))
})

test('草稿预览、应用后画布与导出 SVG 的双键间距、楔宽和虚楔间距一致', async () => {
  const { app, page } = await launchApp()
  await page.evaluate((ket) => window.ketcher!.setMolecule(ket), VERIFICATION_KET)
  const dialog = await openStyleSettings(page)
  await dialog.getByRole('spinbutton', { name: '键间距（键长 %）', exact: true }).fill('40')
  await dialog.getByRole('combobox', { name: '楔键宽度单位' }).selectOption('px')
  await dialog.getByRole('spinbutton', { name: '楔键宽度', exact: true }).fill('10')
  await dialog.getByRole('combobox', { name: '虚楔间距单位' }).selectOption('px')
  await dialog.getByRole('spinbutton', { name: '虚楔间距', exact: true }).fill('5')
  await dialog.getByRole('combobox', { name: '字号单位' }).selectOption('px')
  await dialog.getByRole('spinbutton', { name: '字号', exact: true }).fill('16')

  await expect.poll(async () => metricsOf(await measurePreviewAtFullSize(page)).ratios.doubleSpacing).toBeCloseTo(0.4, 3)
  const preview = metricsOf(await measurePreviewAtFullSize(page))
  expect(preview.wedgeWidth).not.toBeNull()
  expect(preview.hashStep).not.toBeNull()

  await dialog.getByTestId('apply-settings').click()
  const canvas = metricsOf(await measureCanvas(page))
  const file = test.info().outputPath('style-consistent.svg')
  await exportSvg(page, app, file)
  const exported = metricsOf(await measureSvgFile(file))

  for (const [name, actual] of [['canvas', canvas], ['export', exported]] as const) {
    expect(actual.ratios.doubleSpacing, `${name} double spacing`).toBeCloseTo(preview.ratios.doubleSpacing!, 3)
    expect(actual.ratios.wedgeWidth, `${name} wedge width`).toBeCloseTo(preview.ratios.wedgeWidth!, 3)
    expect(actual.ratios.hashStep, `${name} hash step`).toBeCloseTo(preview.ratios.hashStep!, 3)
    expect(actual.lineWidth, `${name} line width`).toBeCloseTo(preview.lineWidth, 3)
    expect(actual.fontSize, `${name} font size`).toBeCloseTo(preview.fontSize!, 2)
  }
  await evidence('style-measurements.json', JSON.stringify({ preview, canvas, exported, file }, null, 2))
  await evidence('style-preview-canvas.png', await page.screenshot())
})

test('英文会话：同页分区、预设操作与提示均英文，语言入口仍在完整菜单', async () => {
  const { app, page: initialPage } = await launchApp()
  let page = initialPage
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('menu-group-language').click()
  await page.getByTestId('menu-language-en').click()
  await page.locator('.menu-hamburger').click()
  if (app) {
    await closeApps()
    const relaunched = await launchApp()
    page = relaunched.page
  } else {
    await page.reload()
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.locator('.menu-hamburger').click()
  await expect(page.getByTestId('menu-group-language')).toContainText('Language')
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('mold-app-settings').click()
  const dialog = page.getByRole('dialog', { name: 'Drawing style' })
  for (const heading of ['Chemical bonds', 'Stereo marks', 'Text', 'Basic graphics', 'Presets']) {
    await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
  await expect(dialog.getByRole('spinbutton', { name: 'Wedge width', exact: true })).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: 'Select preset' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Delete preset', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Apply', exact: true })).toBeVisible()
  await evidence('style-same-page-en.png', await page.screenshot())
})

test('预设保存失败不显示为成功，原列表保留；重试成功，取消不写入', async () => {
  test.skip(!test.info().project.name.startsWith('electron'), '主进程 IPC 故障注入只在桌面壳验证')
  const { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as {
      _invokeHandlers: Map<string, (event: unknown, presets: unknown) => unknown>
    })._invokeHandlers
    const original = handlers.get('preferences:set-presets')
    if (!original) throw new Error('找不到预设写入处理器')
    handlers.set('preferences:set-presets', (event, presets) => {
      if ((globalThis as unknown as { __failPresetWrites?: boolean }).__failPresetWrites) throw new Error('disk full')
      return original(event, presets)
    })
  })
  const failWrites = (value: boolean) => app.evaluate((_electron, fail) => {
    ;(globalThis as unknown as { __failPresetWrites?: boolean }).__failPresetWrites = fail
  }, value)

  const dialog = await openStyleSettings(page)
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('保留预设')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const select = dialog.getByRole('combobox', { name: '选择预设' })
  await expect(select.locator('option', { hasText: '保留预设' })).toHaveCount(1)

  await failWrites(true)
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('失败预设')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByTestId('preset-error')).toContainText('无法保存预设')
  await expect(select.locator('option', { hasText: '失败预设' })).toHaveCount(0)
  await expect(select.locator('option', { hasText: '保留预设' })).toHaveCount(1)

  await dialog.getByRole('button', { name: '重试', exact: true }).click()
  await expect(dialog.getByTestId('preset-error')).toContainText('无法保存预设')

  await failWrites(false)
  await dialog.getByRole('button', { name: '重试', exact: true }).click()
  await expect(dialog.getByTestId('preset-error')).toHaveCount(0)
  await expect(select.locator('option', { hasText: '失败预设' })).toHaveCount(1)

  // 删除失败同样保留原列表，取消后不误删。
  await failWrites(true)
  await select.selectOption({ label: '失败预设' })
  await dialog.getByRole('button', { name: '删除预设', exact: true }).click()
  await expect(dialog.getByTestId('preset-error')).toContainText('无法保存预设')
  await expect(select.locator('option', { hasText: '失败预设' })).toHaveCount(1)
  await dialog.getByTestId('preset-error').getByRole('button', { name: '取消', exact: true }).click()
  await expect(select.locator('option', { hasText: '失败预设' })).toHaveCount(1)
  await failWrites(false)

  await failWrites(true)
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('取消预设')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByTestId('preset-error')).toBeVisible()
  await dialog.getByTestId('preset-error').getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog.getByTestId('preset-error')).toHaveCount(0)
  await expect(select.locator('option', { hasText: '取消预设' })).toHaveCount(0)
  await failWrites(false)
})
