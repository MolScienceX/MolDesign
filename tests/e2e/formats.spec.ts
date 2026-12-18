import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'

const testDirectory = path.resolve('test-results', 'formats')
const runningApps: ElectronApplication[] = []

async function launchApp() {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  const app = await electron.launch(
    executablePath ? { executablePath, env } : { args: ['dist-test'], cwd: process.cwd(), env },
  )
  runningApps.push(app)
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return { app, page }
}

async function clickMenu(app: ElectronApplication, actionId: string) {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error(`菜单项或窗口不存在：${id}`)
    item.click(item, window, {})
  }, actionId)
}

async function mockOpenDialog(app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] })
  }, filePath)
}

async function mockSaveDialog(app: ElectronApplication, filePath: string, formatLabel?: string | number) {
  await app.evaluate(({ dialog }, selection) => {
    dialog.showSaveDialog = async (...args: unknown[]) => {
      const options = args[args.length - 1] as Electron.SaveDialogOptions
      const extension = selection.filePath.split('.').pop()?.toLowerCase()
      const matchedIndex = options.filters?.findIndex((filter) =>
        typeof selection.formatLabel === 'string'
          ? filter.name.includes(selection.formatLabel as string)
          : filter.extensions.includes(extension ?? ''),
      ) ?? -1
      return {
        canceled: false,
        filePath: selection.filePath,
        filterIndex: typeof selection.formatLabel === 'number'
          ? selection.formatLabel
          : matchedIndex + 1,
      }
    }
  }, { filePath, formatLabel })
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  await Promise.all(runningApps.splice(0).map(async (app) => {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    }).catch(() => undefined)
    await app.close().catch(() => undefined)
  }))
})

test.afterAll(async () => {
  await rm(testDirectory, { recursive: true, force: true })
})

test('saves and opens MOL, SMILES, SDF, CDXML, and CDX through one save dialog', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const formats = [
    ['ethanol-v2000.mol', 'V2000', 'utf8', 'MOL V2000'],
    ['ethanol-v3000.mol', 'V3000', 'utf8', 'MOL V3000'],
    ['ethanol.smi', 'CCO', 'utf8', 'SMILES'],
    ['ethanol.sdf', '$$$$', 'utf8', 'SDF'],
    ['ethanol.cdxml', '<CDXML', 'utf8', 'ChemDraw XML'],
    ['ethanol.cdx', 'VjCD0100', 'latin1', 'ChemDraw 二进制'],
  ] as const

  for (const [name, marker, encoding, formatLabel] of formats) {
    const documentPath = path.join(testDirectory, name)
    await mockSaveDialog(app, documentPath, formatLabel)
    await clickMenu(app, 'save-as')
    if (formatLabel === 'SMILES') await page.getByTestId('confirm-accept').click()
    await expect.poll(() => readFile(documentPath, { encoding }).catch(() => '')).toContain(marker)
    await mockOpenDialog(app, documentPath)
    await clickMenu(app, 'open')
    await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
    await expect(page).toHaveTitle(`${name} - 分子设计（MolDesign）`)
    expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBeGreaterThan(0)
  }
})

test('confirms before saving canvas text to a lossy MOL format', async () => {
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'text-object.mol')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const editor = page.locator('[data-ketcher-editor]:visible')
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await editor.getByTestId('ketcher-canvas').click({ position: { x: 320, y: 220 } })
  await page.getByTestId('inline-text-editor').fill('说明文字')
  await page.getByTestId('inline-text-editor').press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)

  await mockSaveDialog(app, documentPath, 'MOL V3000')
  await clickMenu(app, 'save-as')
  const lossyDialog = page.getByTestId('confirm-dialog')
  await expect(lossyDialog).toBeVisible()
  await expect(lossyDialog).toContainText('文本 ×1')
  await page.getByTestId('confirm-cancel').click()
  await expect(lossyDialog).toHaveCount(0)
  await expect(page).toHaveTitle('*未命名 - 分子设计（MolDesign）')
  await expect.poll(() => readFile(documentPath, 'utf8').catch(() => '')).toBe('')

  await clickMenu(app, 'save-as')
  await expect(lossyDialog).toBeVisible()
  await page.getByTestId('confirm-accept').click()
  await expect.poll(() => readFile(documentPath, 'utf8').catch(() => '')).toContain('V3000')
})

test('saves and opens an RXN reaction through the same dialog', async () => {
  const { app, page } = await launchApp()
  const reactionPath = path.join(testDirectory, 'reaction.rxn')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  await mockSaveDialog(app, reactionPath)
  await clickMenu(app, 'save-as')
  await expect.poll(() => readFile(reactionPath, 'utf8').catch(() => '')).toContain('$RXN')
  await mockOpenDialog(app, reactionPath)
  await clickMenu(app, 'open')
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
  await expect(page).toHaveTitle('reaction.rxn - 分子设计（MolDesign）')
  expect(await page.evaluate(() => ({
    reaction: window.ketcher!.containsReaction(),
    atoms: window.ketcher!.editor.struct().atoms.size,
  }))).toEqual({ reaction: true, atoms: 6 })
})

for (const [extension, marker, encoding] of [
  ['cdxml', '<CDXML', 'utf8'],
  ['cdx', 'VjCD0100', 'latin1'],
] as const) {
  test(`${extension.toUpperCase()} 保留能力实测`, async () => {
    const { app, page } = await launchApp()
    const name = `reaction-objects.${extension}`
    const target = path.join(testDirectory, name)
    const counts = () => page.evaluate(() => {
      const struct = window.ketcher!.editor.struct()
      return { texts: struct.texts.size, rxnArrows: struct.rxnArrows.size, simpleObjects: struct.simpleObjects.size }
    })
    await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
    const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
    await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
    await canvas.click({ position: { x: 320, y: 220 } })
    await page.getByTestId('inline-text-editor').fill('说明文字')
    await page.getByTestId('inline-text-editor').press('Enter')
    await page.locator('.left-tool-panel').getByTestId('mold-shape-line').click()
    const bounds = await canvas.boundingBox()
    expect(bounds).not.toBeNull()
    await page.mouse.move(bounds!.x + 300, bounds!.y + 330)
    await page.mouse.down()
    await page.mouse.move(bounds!.x + 440, bounds!.y + 360, { steps: 5 })
    await page.mouse.up()
    const before = await counts()
    expect(before).toEqual({ texts: 1, rxnArrows: 1, simpleObjects: 1 })

    await mockSaveDialog(app, target)
    await clickMenu(app, 'save-as')
    await expect.poll(() => readFile(target, { encoding }).catch(() => '')).toContain(marker)
    await mockOpenDialog(app, target)
    await clickMenu(app, 'open')
    await expect(page.getByRole('tab')).toHaveCount(2)
    await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
    await expect(page).toHaveTitle(`${name} - 分子设计（MolDesign）`)
    const after = await counts()
    await test.info().attach('格式往返对象数', { body: JSON.stringify({ before, after }), contentType: 'application/json' })
    console.log(extension, { before, after })
    expect(after).toEqual(before)
  })
}

test('saving an opened MOL document preserves its path and V2000 format', async () => {
  const { app, page } = await launchApp()
  const sourcePath = path.join(testDirectory, 'source.mol')
  const molfile = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    return window.ketcher!.getMolfile('v2000')
  })
  await writeFile(sourcePath, molfile, 'utf8')
  await mockOpenDialog(app, sourcePath)
  await clickMenu(app, 'open')
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
  await expect(page).toHaveTitle('source.mol - 分子设计（MolDesign）')

  await page.evaluate(() => window.ketcher!.setMolecule('CCN'))
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('source.mol - 分子设计（MolDesign）')
  const saved = await readFile(sourcePath, 'utf8')
  expect(saved).toContain('V2000')
  expect(saved).not.toContain('V3000')
})

test('opens the synthetic KDX and INT samples and defaults to MOLD save-as', async () => {
  const { app, page } = await launchApp()
  for (const fixture of ['kingdraw-sample.kdx', 'indraw-sample.int']) {
    await mockOpenDialog(app, path.resolve('tests/fixtures', fixture))
    await clickMenu(app, 'open')
    await expect(page).toHaveTitle(`${fixture} - 分子设计（MolDesign）`)
    expect(await page.evaluate(() => ({
      atoms: window.ketcher!.editor.struct().atoms.size,
      bonds: window.ketcher!.editor.struct().bonds.size,
    }))).toEqual({ atoms: 6, bonds: 6 })
  }

  const targetPath = path.join(testDirectory, 'imported-structure.mold')
  await mockSaveDialog(app, targetPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('imported-structure.mold - 分子设计（MolDesign）')
  const files = unzipSync(await readFile(targetPath))
  expect(strFromU8(files['structure.mol'])).toContain('V3000')
  expect(JSON.parse(strFromU8(files['content.ket']))).toHaveProperty('root')
})

test('keeps the current canvas and document state when opening a damaged file', async () => {
  const { app, page } = await launchApp()
  const validPath = path.join(testDirectory, 'valid.mold')
  const damagedPath = path.join(testDirectory, 'damaged.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await mockSaveDialog(app, validPath, 1)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('valid.mold - 分子设计（MolDesign）')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect(page).toHaveTitle('*valid.mold - 分子设计（MolDesign）')
  await writeFile(damagedPath, '{"root":{"nodes":[invalid json]', 'utf8')
  await mockOpenDialog(app, damagedPath)
  await clickMenu(app, 'open')
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('当前文档未被修改')
  await expect(page).toHaveTitle('*valid.mold - 分子设计（MolDesign）')
  await expect(page.getByTestId('document-state')).not.toHaveText('正在处理文档')
  console.info(`S01.12 损坏文件回滚 ${JSON.stringify(await page.evaluate(() => ({
    active: document.querySelector<HTMLElement>('.editor-tab-content.active')?.dataset.tabId,
    ketcherId: window.ketcher!.editor.ketcherId,
    id: window.ketcher!.id,
    atoms: window.ketcher!.editor.struct().atoms.size,
  })))}`)
  console.info(`S01.12 回滚转换 ${await page.evaluate(async () => {
    const ketcher = window.ketcher!
    try {
      return JSON.stringify({ id: ketcher.id, smiles: await ketcher.getSmiles() })
    } catch (error) {
      return JSON.stringify({ id: ketcher.id, error: String(error) })
    }
  })}`)
  await expect.poll(() => page.evaluate(() => window.ketcher!.getSmiles())).toBe('CCO')
})


test('opens a legacy plain-KET MOLD fixture and upgrades it on save', async () => {
  const { app, page } = await launchApp()
  const targetPath = path.join(testDirectory, 'upgraded.mold')
  await writeFile(targetPath, await readFile(path.resolve('tests/fixtures', 'legacy-ket.mold')))
  await mockOpenDialog(app, targetPath)
  await clickMenu(app, 'open')
  await expect(page).toHaveTitle('upgraded.mold - 分子设计（MolDesign）')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(1)

  await mockSaveDialog(app, targetPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('upgraded.mold - 分子设计（MolDesign）')
  await expect.poll(async () => (await readFile(targetPath)).subarray(0, 2).toString()).toBe('PK')
  const files = unzipSync(await readFile(targetPath))
  expect(JSON.parse(strFromU8(files['manifest.json']))).toMatchObject({
    format: 'moldesign-mold',
    formatVersion: 2,
  })
})

test('salvages a molecule from the generic payload when authoritative KET is damaged', async () => {
  const { app, page } = await launchApp()
  await mockOpenDialog(app, path.resolve('tests/fixtures', 'damaged-content-salvage.mold'))
  await clickMenu(app, 'open')
  await expect(page).toHaveTitle('damaged-content-salvage-恢复副本.mold - 分子设计（MolDesign）')
  await expect(page.getByRole('alert')).toContainText('已从通用载荷恢复分子结构')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(1)
})
