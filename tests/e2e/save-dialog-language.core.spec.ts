import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, launchApp, waitForTabEditor } from './helpers'
import { saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const evidenceDirectory = process.env.SAVE_EVIDENCE_DIR
async function evidence(name: string, body: string | Buffer): Promise<void> {
  if (!evidenceDirectory) return
  await mkdir(evidenceDirectory, { recursive: true })
  await writeFile(path.join(evidenceDirectory, name), body)
}

interface CapturedDialog {
  kind: 'save' | 'open'
  defaultPath?: string
  filters?: { name: string; extensions: string[] }[]
}

async function captureDialogs(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const host = globalThis as unknown as { __capturedDialogs: CapturedDialog[] }
    host.__capturedDialogs = []
    dialog.showSaveDialog = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.SaveDialogOptions
      host.__capturedDialogs.push({ kind: 'save', defaultPath: options?.defaultPath, filters: options?.filters })
      return { canceled: true, filePath: '' }
    }
    dialog.showOpenDialog = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.OpenDialogOptions
      host.__capturedDialogs.push({ kind: 'open', filters: options?.filters })
      return { canceled: true, filePaths: [] }
    }
  })
}

async function captured(app: ElectronApplication, kind: 'save' | 'open'): Promise<CapturedDialog> {
  return app.evaluate((_electron, wanted) => {
    const list = (globalThis as unknown as { __capturedDialogs: CapturedDialog[] }).__capturedDialogs
    const entry = [...list].reverse().find((item) => item.kind === wanted)
    if (!entry) throw new Error(`没有捕获到 ${wanted} 对话框`)
    return entry
  }, kind)
}

async function triggerSaveAs(page: Page): Promise<void> {
  await page.keyboard.press('Control+Shift+S')
}

async function triggerOpen(page: Page): Promise<void> {
  await page.keyboard.press('Control+O')
}

async function switchToEnglish(page: Page): Promise<void> {
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('menu-group-language').click()
  await page.getByTestId('menu-language-en').click()
  await page.keyboard.press('Escape')
}

async function openInEnglish(app: ElectronApplication, page: Page, target: string): Promise<void> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
  }, target)
  await triggerOpen(page)
  const name = path.basename(target)
  await expect(page).toHaveTitle(new RegExp(`^\\*?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} - `), { timeout: 30_000 })
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
}

async function captureSaveCancel(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const host = globalThis as unknown as { __capturedDialogs: CapturedDialog[] }
    host.__capturedDialogs = []
    dialog.showSaveDialog = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.SaveDialogOptions
      host.__capturedDialogs.push({ kind: 'save', defaultPath: options?.defaultPath, filters: options?.filters })
      return { canceled: true, filePath: '' }
    }
  })
}

async function saveDialogTo(app: ElectronApplication, target: string): Promise<void> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
  }, target)
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

test('中文新建稿：保存/打开对话框使用中文格式名和未命名.mold', async () => {
  test.skip(!test.info().project.name.startsWith('electron'), 'Windows 原生对话框只在 Electron 启用')
  const { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await captureDialogs(app)

  await triggerSaveAs(page)
  const save = await captured(app, 'save')
  expect(save.defaultPath).toBe('未命名.mold')
  expect(save.filters?.map((filter) => filter.name)).toEqual([
    '分子设计文档（.mold）',
    'MOL V3000（.mol）',
    'MOL V2000（.mol）',
    'RXN 反应（.rxn）',
    'SDF（.sdf）',
    'SMILES（.smi）',
    'ChemDraw XML（.cdxml）',
    'ChemDraw 二进制（.cdx）',
  ])
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')

  await triggerOpen(page)
  const open = await captured(app, 'open')
  expect(open.filters?.map((filter) => filter.name)).toEqual([
    '所有支持的分子格式',
    'MOL 分子文件',
    'KingDraw 文档（基础结构读取）',
    'InDraw 文档（基础结构读取）',
    '其他化学格式',
    '分子设计兼容文档',
    '所有文件',
  ])
  await evidence('save-dialog-zh.json', JSON.stringify({
    save: { defaultPath: save.defaultPath, filters: save.filters?.map((filter) => filter.name) },
    open: { filters: open.filters?.map((filter) => filter.name) },
  }, null, 2))
})

test('英文新建稿：保存/打开对话框使用英文格式名和 Untitled.mold', async () => {
  test.skip(!test.info().project.name.startsWith('electron'), 'Windows 原生对话框只在 Electron 启用')
  let { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await switchToEnglish(page)
  await closeApps()
  ;({ app, page } = await launchApp())
  if (!app) throw new Error('需要桌面壳')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await captureDialogs(app)

  await triggerSaveAs(page)
  const save = await captured(app, 'save')
  expect(save.defaultPath).toBe('Untitled.mold')
  expect(save.filters?.map((filter) => filter.name)).toEqual([
    'MolDesign document (.mold)',
    'MOL V3000 (.mol)',
    'MOL V2000 (.mol)',
    'RXN reaction (.rxn)',
    'SDF (.sdf)',
    'SMILES (.smi)',
    'ChemDraw XML (.cdxml)',
    'ChemDraw binary (.cdx)',
  ])

  await triggerOpen(page)
  const open = await captured(app, 'open')
  expect(open.filters?.map((filter) => filter.name)).toEqual([
    'All supported molecular formats',
    'MOL molecular file',
    'KingDraw document (basic structures)',
    'InDraw document (basic structures)',
    'Other chemical formats',
    'MolDesign compatible document',
    'All files',
  ])
  await evidence('save-dialog-en.json', JSON.stringify({
    save: { defaultPath: save.defaultPath, filters: save.filters?.map((filter) => filter.name) },
    open: { filters: open.filters?.map((filter) => filter.name) },
  }, null, 2))
})

test('英文已命名文件：未命名.mold 与 未命名.谱图.mold 原名保留，取消和失败不碰原件/图稿/标签', async ({}, testInfo) => {
  test.skip(!test.info().project.name.startsWith('electron'), 'Windows 原生对话框只在 Electron 启用')
  const dir = testInfo.outputPath()
  const plain = path.join(dir, '未命名.mold')
  const spectral = path.join(dir, '未命名.谱图.mold')
  let { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await saveMold(page, app, plain)
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCN'))
  await saveMold(page, app, spectral, /^另存为/)
  await switchToEnglish(page)
  await closeApps()

  for (const [index, target] of [plain, spectral].entries()) {
    ;({ app, page } = await launchApp())
    if (!app) throw new Error('需要桌面壳')
    await openInEnglish(app, page, target)
    await captureSaveCancel(app)
    const bytesBefore = await readFile(target)
    const activeTab = page.locator('.document-tab[aria-selected="true"] .document-tab-name')
    const tabBefore = await activeTab.innerText()
    await page.evaluate(() => window.ketcher!.setMolecule('CCC'))
    const ketBefore = await page.evaluate(() => window.ketcher!.getKet())
    await expect.poll(() => page.title()).toMatch(/^\*/)
    const titleDirty = await page.title()
    const tabDirty = await activeTab.innerText()
    expect(clean(tabDirty)).toBe(`*${clean(tabBefore)}`)

    await triggerSaveAs(page)
    const save = await captured(app, 'save')
    expect(save.defaultPath).toBe(path.basename(target))

    expect((await readFile(target)).equals(bytesBefore)).toBe(true)
    expect(await page.title()).toBe(titleDirty)
    expect(await activeTab.innerText()).toBe(tabDirty)
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ketBefore)

    // 失败路径：选择不存在的目录作为目标，保留原件、图稿和标签。
    await saveDialogTo(app, path.join(dir, `missing-${index}`, 'out.mold'))
    await triggerSaveAs(page)
    await expect(page.locator('[data-testid="toast"]')).toBeVisible({ timeout: 10_000 })
    expect((await readFile(target)).equals(bytesBefore)).toBe(true)
    expect(await page.title()).toBe(titleDirty)
    expect(await activeTab.innerText()).toBe(tabDirty)
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ketBefore)
    await evidence(`opened-${index}.json`, JSON.stringify({
      target: path.basename(target),
      defaultPath: save.defaultPath,
      bytes: bytesBefore.length,
      title: titleDirty,
      tab: tabDirty,
      ket: ketBefore,
      errorToast: await page.locator('[data-testid="toast"]').innerText().catch(() => ''),
    }, null, 2))
    await evidence(`opened-${index}.png`, await page.screenshot())
    await closeApps()
  }
})
