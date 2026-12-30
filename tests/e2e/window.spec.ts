import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { _electron as electron } from 'playwright'
import { access } from 'node:fs/promises'
import path from 'node:path'
type ChemicalMimeType = Parameters<NonNullable<Window['ketcher']>['structService']['automap']>[0]['output_format']
import { closeApps, launchApp, mockSaveDialog } from './helpers'

let electronApp: ElectronApplication
let page: Page
const consoleErrors: string[] = []

test.beforeAll(async () => {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE

  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.resolve('test-results/window-user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  electronApp = await electron.launch(
    executablePath
      ? { executablePath, env }
      : {
          args: ['dist-test'],
          cwd: process.cwd(),
          env,
        },
  )
  page = await electronApp.firstWindow()
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(
        `${message.text()} ${JSON.stringify(message.location())}`,
      )
    }
  })

  try {
    await page.waitForFunction(() => Boolean(window.ketcher), undefined, {
      timeout: 45_000,
    })
  } catch (error) {
    console.error('浏览器错误：', consoleErrors)
    const bodyText = await page
      .locator('body')
      .innerText()
      .catch(() => '<页面已关闭或不可用>')
    console.error('页面内容：', bodyText)
    throw error
  }
})

test.afterAll(async () => {
  await electronApp.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    })
  })
  await electronApp.close()
})

test('opens MolDesign with Chinese menus and a ready editor', async () => {
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  await expect(page.getByTestId('editor-status')).toHaveText(
    '分子结构编辑器已就绪',
  )
  const visibleEditor = page.locator('[data-ketcher-editor]:visible')
  await expect(visibleEditor.getByTestId('ketcher-canvas')).toBeVisible()
  expect(await page.evaluate(() => globalThis.location.protocol)).toBe('app:')

  const menuLabels = await electronApp.evaluate(({ Menu }) => {
    return Menu.getApplicationMenu()?.items.map((item) => item.label) ?? []
  })
  expect(menuLabels).toEqual(['文件', '编辑', '结构', '工具', '视图', '窗口', '帮助'])
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await expect(page.locator('.menu-primary')).toContainText('结构')
  await page.keyboard.press('Escape')
})

test('hides built-in open, save, and clear buttons', async () => {
  const visibleEditor = page.locator('[data-ketcher-editor]:visible')
  await expect(visibleEditor.getByTestId('open-file-button')).toHaveCount(0)
  await expect(visibleEditor.getByTestId('save-file-button')).toHaveCount(0)
  await expect(visibleEditor.getByTestId('clear-canvas')).toHaveCount(0)
})

test('uses a two-column left toolbar and opens settings and checks from the Chinese command bar', async () => {
  const leftPanel = page.locator('.left-tool-panel')
  const selectBounds = await leftPanel.getByTestId('mold-left-toolbar-buttons').getByTestId('mold-select-rectangle').boundingBox()
  const templateBounds = await leftPanel.getByTestId('mold-template-0').boundingBox()
  expect(selectBounds).not.toBeNull()
  expect(templateBounds).not.toBeNull()
  expect(templateBounds!.x).toBeGreaterThanOrEqual(selectBounds!.x)
  expect(templateBounds!.x).toBeLessThan(selectBounds!.x + 88)
  await expect(page.getByTestId('settings-button')).toBeHidden()
  await page.getByTestId('mold-app-settings').click()
  await expect(page.getByRole('dialog')).toContainText('样式设计')
  await page.getByRole('dialog').getByTestId('close-window-button').click()
  await page.getByRole('navigation', { name: '常用命令' }).getByRole('button', { name: '结构式美化' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.shell-brand')).toBeInViewport()
  await expect(leftPanel).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollLeft + document.body.scrollLeft)).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/window-layout.png' })
})

test('shows Chinese editor controls and template groups', async () => {
  await expect(page.getByTestId('mold-layout')).toHaveAttribute(
    'title',
    /^结构式美化/,
  )
  await expect(page.locator('.command-zones').getByTestId('mold-aromatize')).toHaveAttribute(
    'title',
    /^芳香化/,
  )
  await expect(page.getByTestId('settings-button')).toHaveAttribute(
    'title',
    /^设置/,
  )

  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  const panel = page.getByTestId('template-panel')
  await expect(panel).toContainText('模板库')
  await expect(panel).toContainText('环烷烃')
  await expect(panel).toContainText('我的模板')
  const categories = panel.locator('.template-category-list')
  await expect(categories.locator('button:not([data-testid="template-group-recent"]):not([data-testid="template-group-custom"])')).toHaveCount(15)
  await expect(categories.getByTestId('template-group-Functional Groups')).toHaveText(/^基团/)
  await expect(categories.getByTestId('template-group-custom')).toHaveText(/^我的模板/)
  await panel.getByTitle('收起模板库').click()
})

test('opens the structure library with locally rendered previews', async () => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()

  const panel = page.getByTestId('template-panel')
  await expect(panel).toBeVisible()
  await panel.getByTestId('template-group-Rings').click()
  const benzene = page.locator('.template-card').filter({ hasText: 'Benzene' }).locator('.template-preview')
  await expect(benzene.locator('img')).toBeVisible({ timeout: 15_000 })
  await benzene.click()
  await expect.poll(() => page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { tool: () => unknown }
    const tool = editor.tool() as { constructor?: { name?: string } } | null
    return tool?.constructor?.name
  })).toBe('TemplateTool')
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 850, y: 430 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await expect(panel).toHaveCount(0)
})

test('runs layout and aromatization through Indigo in the packaged app', async () => {
  const result = await page.evaluate(async (outputFormat) => {
    const ketcher = window.ketcher!
    await ketcher.setMolecule('C1=CC=CC=C1')
    await ketcher.layout()
    const layoutSmiles = await ketcher.getSmiles()
    const aromatized = await ketcher.structService.aromatize({
      struct: await ketcher.getKet(),
      output_format: outputFormat,
    })
    await ketcher.setMolecule(aromatized.struct)

    return {
      layoutSmiles,
      aromaticSmiles: await ketcher.getSmiles(),
    }
  }, 'chemical/x-indigo-ket' as ChemicalMimeType)

  expect(result.layoutSmiles).toBeTruthy()
  expect(result.aromaticSmiles).toBe('c1ccccc1')
})

test('draws a bond with real pointer input', async () => {
  const atomCountBefore = await page.evaluate(
    () => window.ketcher!.editor.struct().atoms.size,
  )
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()

  const canvas = page
    .locator('[data-ketcher-editor]:visible')
    .getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  expect(bounds).not.toBeNull()

  const startX = bounds!.x + bounds!.width * 0.7
  const startY = bounds!.y + bounds!.height * 0.7
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 90, startY, { steps: 8 })
  await page.mouse.up()

  const atomCountAfter = await page.evaluate(
    () => window.ketcher!.editor.struct().atoms.size,
  )
  expect(atomCountAfter).toBeGreaterThan(atomCountBefore)
})

test('has no runtime, CSP, WASM, or worker errors', async () => {
  expect(consoleErrors).toEqual([])
})

test.describe('关窗保存全部', () => {
  test.afterEach(closeApps)

  test('两个修改标签关窗选择保存全部时依次写出并关闭窗口', async ({}, testInfo) => {
    const { app, page } = await launchApp()
    expect(app).toBeTruthy()
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')

    await page.getByTestId('new-document-tab').click()
    await expect(page.locator('.document-tab')).toHaveCount(2)
    await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
    await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
    await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')

    const file1 = testInfo.outputPath('save-all-1.mold')
    const file2 = testInfo.outputPath('save-all-2.mold')
    await app!.evaluate(({ dialog }, targets) => {
      let index = 0
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
      dialog.showSaveDialog = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.SaveDialogOptions
        const filterIdx = options.filters?.findIndex((filter) => filter.extensions.includes('mold')) ?? -1
        if (filterIdx < 0) throw new Error('保存对话框缺少 .mold 格式')
        const target = targets[index++]
        if (!target) return { canceled: true, filePath: '' }
        return { canceled: false, filePath: target, filterIndex: filterIdx + 1 }
      }
    }, [file1, file2])

    const closed = page.waitForEvent('close', { timeout: 30_000 })
    await app!.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.close()
    })
    await closed

    await expect(access(file1)).resolves.toBeUndefined()
    await expect(access(file2)).resolves.toBeUndefined()
  })

  test('关窗保存全部时取消保存对话框会保持窗口打开并提示', async ({}, testInfo) => {
    const { app, page } = await launchApp()
    expect(app).toBeTruthy()
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')

    await mockSaveDialog(app!, testInfo.outputPath('unused.mold'), 'mold')
    await app!.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
      dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })
    })

    await app!.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.close()
    })

    await expect(page.getByTestId('toast')).toContainText('未能全部保存')
    expect(page.isClosed()).toBe(false)
  })
})
