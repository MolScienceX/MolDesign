import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { decodeOleContainer } from '../../packages/core/src/services/office/oleContainer'
import { moldBase64ToBytes, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { strFromU8, unzipSync } from 'fflate'
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { _electron as electron } from 'playwright'

const testDirectory = path.resolve('test-results', 'office-integration')
const useRegisteredServer = process.env.MOLDESIGN_TEST_USE_REGISTERED_OLE === '1'
const runningApps: ElectronApplication[] = []

function oleServerPath() {
  return process.env.MOLDESIGN_EXECUTABLE
    ? path.join(path.dirname(process.env.MOLDESIGN_EXECUTABLE), 'resources/ole/x64/MolDesign.Ole.exe')
    : path.resolve('resources/ole/x64/MolDesign.Ole.exe')
}

async function launchApp(extraEnv: Record<string, string> = {}) {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
    ...extraEnv,
  }
  const app = await electron.launch(
    executablePath
      ? { executablePath, env }
      : { args: ['dist-test'], cwd: process.cwd(), env },
  )
  runningApps.push(app)
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, {
    timeout: 45_000,
  })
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

async function pressCtrlC(app: ElectronApplication) {
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'Control',
      modifiers: ['control'],
    })
    contents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'C',
      modifiers: ['control'],
    })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'C' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' })
  })
}

async function pressCtrlV(app: ElectronApplication) {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'Control',
      modifiers: ['control'],
    })
    contents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'V',
      modifiers: ['control'],
    })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'V' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' })
  })
}

async function mockSaveDialog(app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showSaveDialog = async () => ({
      canceled: false,
      filePath: selectedPath,
      filterIndex: 1,
    })
  }, filePath)
}

test.beforeAll(() => {
  if (!useRegisteredServer) execFileSync(oleServerPath(), ['/RegServer'])
})

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  await Promise.all(
    runningApps.splice(0).map(async (app) => {
      await app
        .evaluate(({ dialog }) => {
          dialog.showMessageBox = async () => ({
            response: 1,
            checkboxChecked: false,
          })
        })
        .catch(() => undefined)
      await app.close().catch(() => undefined)
    }),
  )
})

test.afterAll(async () => {
  if (!useRegisteredServer) execFileSync(oleServerPath(), ['/UnregServer'])
  await rm(testDirectory, { recursive: true, force: true })
})

test('copies molecule data as OLE without plain text', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](N)C(=O)O'))
  const editor = page.locator('[data-ketcher-editor]:visible')
  await editor.getByTestId('ketcher-canvas').click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+A')
  const selection = await page.evaluate(() => window.ketcher!.editor.selection())
  expect(selection?.atoms?.length ?? 0).toBeGreaterThan(0)
  await pressCtrlC(app)

  await expect
    .poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), {
      timeout: 30_000,
    })
    .toEqual(
      expect.arrayContaining([
        'Embed Source',
        'ChemDraw',
        'CDX',
        'CDXML',
        'KET',
        'MOL',
        'SMILES',
        'SDF',
      ]),
    )
  const formats = await page.evaluate(() => window.desktopApi.inspectClipboard())
  expect(formats).not.toContain('CF_UNICODETEXT')
  expect(formats).toContain('Rich Text Format')
  expect(formats).toContain('CF_ENHMETAFILE')
  expect(formats.indexOf('Rich Text Format')).toBeLessThan(formats.indexOf('CF_ENHMETAFILE'))
  const ket = await page.evaluate(() => window.desktopApi.readKetClipboard())
  expect(JSON.parse(ket)).toHaveProperty('root')
})

test('reports editable OLE exactly once for menu, toolbar, context menu and Ctrl+C', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const initialSelection = await page.evaluate(() => window.ketcher!.editor.selection())
  expect(initialSelection?.atoms?.length ?? 0).toBeGreaterThan(0)

  const expectCopied = async (entry: string, copy: () => Promise<void>) => {
    console.log(`OLE copy entry: ${entry}`)
    await copy()
    await expect(page.getByRole('alert')).toContainText('已复制可编辑对象')
    await expect(page.getByRole('alert')).toHaveCount(1)
    await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard().catch(() => [])), { timeout: 30_000 }).toContain('Embed Source')
    await page.getByRole('button', { name: '关闭提示' }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
  }

  await expectCopied('menu', () => clickMenu(app, 'office-copy'))
  await expectCopied('toolbar', async () => {
    await page.locator('.command-zones').getByRole('button', { name: '复制', exact: true }).click({ delay: 550 })
    await page.locator('.toolbar-dropdown').getByRole('button', { name: '复制 Ctrl+C', exact: true }).click()
  })
  await expectCopied('context', async () => {
    await page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]').click({ button: 'right', force: true })
    await expect(page.locator('.context-menu')).toBeVisible()
    await page.locator('.context-menu').getByRole('menuitem', { name: /^复制为/ }).click()
    await page.locator('.context-menu').getByRole('menuitem', { name: '复制到 Office', exact: true }).click()
  })
  await expectCopied('shortcut', () => pressCtrlC(app))
})

test('round-trips KET through application paste', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const editor = page.locator('[data-ketcher-editor]:visible')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await editor.getByTestId('ketcher-canvas').click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+A')
  expect(await page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length)).toBe(3)
  await pressCtrlC(app)
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), {
    timeout: 30_000,
  }).toContain('KET')

  await page.keyboard.press('Control+n')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 40, y: 40 } })
  await pressCtrlV(app)
  await expect.poll(() => page.evaluate(() => window.ketcher!.getSmiles())).toBe('CCO')
})

test('keeps chemical clipboard formats consistent between OLE and static fallback paths', async () => {
  const { app, page } = await launchApp()
  const payload = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    const ket = await window.ketcher!.getKet()
    const image = await window.ketcher!.generateImage(ket, { outputFormat: 'svg' })
    return { Ket: ket, Svg: await image.text() }
  })
  const editor = page.locator('[data-ketcher-editor]:visible')
  await editor.getByTestId('ketcher-canvas').click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+A')
  const selection = await page.evaluate(() => window.ketcher!.editor.selection())
  expect(selection?.atoms?.length ?? 0).toBeGreaterThan(0)
  await pressCtrlC(app)
  let oleFormats: string[] = []
  await expect.poll(async () => {
    oleFormats = await page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => [])
    return oleFormats
  }, {
    timeout: 30_000,
  }).toEqual(expect.arrayContaining([
    'Embed Source', 'ChemDraw', 'CDX', 'CDXML', 'KET', 'MOL', 'SMILES', 'SDF',
  ]))

  await app.evaluate(({ clipboard }) => clipboard.clear())
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const helperPath = executablePath
    ? path.join(path.dirname(executablePath), 'resources', 'office', 'MolDesign.Office.exe')
    : path.resolve('resources', 'office', 'MolDesign.Office.exe')
  const requestPath = path.join(testDirectory, 'static-copy-request.json')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(requestPath, JSON.stringify({
    CdxBase64: Buffer.from('cdx').toString('base64'),
    Cdxml: '<CDXML />',
    ...payload,
    Mol: 'mol',
    Smiles: 'CCO',
    Sdf: 'sdf',
  }), 'utf8')
  await expect.poll(() => {
    try {
      execFileSync(helperPath, ['copy', requestPath], { timeout: 30_000, stdio: 'pipe' })
      return true
    } catch (error) {
      const failure = error as { stderr?: Buffer }
      console.log(`静态 EMF 写板失败：${failure.stderr?.toString() ?? String(error)}`)
      return false
    }
  }, { timeout: 30_000 }).toBe(true)
  const chemicalFormats = [
    'ChemDraw',
    'CDX',
    'CDXML',
    'KET',
    'MOL',
    'SMILES',
    'SDF',
  ]
  let staticFormats: string[] = []
  await expect.poll(async () => {
    staticFormats = await page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => [])
    return staticFormats
  }, {
    timeout: 30_000,
  }).toEqual(expect.arrayContaining(['CF_ENHMETAFILE', ...chemicalFormats]))
  expect(oleFormats).toEqual(expect.arrayContaining(chemicalFormats))
  expect(staticFormats).toEqual(expect.arrayContaining(['CF_ENHMETAFILE', ...chemicalFormats]))
  expect(oleFormats).not.toContain('CF_UNICODETEXT')
  expect(staticFormats).not.toContain('CF_UNICODETEXT')
  expect(staticFormats).not.toContain('Embed Source')
  const emf = await page.evaluate(() => window.desktopApi.inspectEmf())
  expect(emf.rasterRecords).toBe(0)
  expect(emf.recordCount).toBeGreaterThan(2)
  expect(emf.bytes).toBeGreaterThan(0)
})

test('copies only the selected fragment with matching KET and vector EMF', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO.N'))
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2], bonds: [0, 1] }))
  const before = await page.evaluate(() => window.ketcher!.getKet())
  await pressCtrlC(app)

  await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => '')), { timeout: 30_000 }).toContain('mol0')
  const clipboardKet = await page.evaluate(() => window.desktopApi.readKetClipboard())
  const parsed = JSON.parse(clipboardKet) as { mol0: { atoms: Array<{ label: string }>; bonds: unknown[] } }
  expect(parsed.mol0.atoms).toHaveLength(3)
  expect(parsed.mol0.bonds).toHaveLength(2)
  expect(parsed.mol0.atoms.some((atom) => atom.label === 'N')).toBe(false)
  const emf = await page.evaluate(() => window.desktopApi.inspectEmf())
  expect(emf.rasterRecords).toBe(0)
  expect(emf.bytes).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
})

test('rapid copy A then B overwrites payloads and pastes only B', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await pressCtrlC(app)
  await expect(page.getByRole('alert')).toContainText('已复制可编辑对象')
  await page.getByRole('button', { name: '关闭提示' }).click()
  await page.evaluate(() => window.ketcher!.setMolecule('N'))
  await pressCtrlC(app)
  await expect(page.getByRole('alert')).toContainText('已复制可编辑对象')

  const clipboardKet = await page.evaluate(() => window.desktopApi.readKetClipboard())
  const parsed = JSON.parse(clipboardKet) as { mol0: { atoms: Array<{ label: string }>; bonds?: unknown[] } }
  expect(parsed.mol0.atoms).toEqual([expect.objectContaining({ label: 'N' })])
  expect(parsed.mol0.bonds ?? []).toHaveLength(0)
  await clickMenu(app, 'new')
  await page.getByTestId('unsaved-discard').click()
  await pressCtrlV(app)
  await expect.poll(() => page.evaluate(() => window.ketcher!.getSmiles())).toBe('N')
})

test('copies a reaction as RXN without failing on MOL generation', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  const editor = page.locator('[data-ketcher-editor]:visible')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await editor.getByTestId('ketcher-canvas').click({ position: { x: 40, y: 40 } })
  await pressCtrlC(app)

  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), {
    timeout: 30_000,
  }).toEqual(expect.arrayContaining(['RXN', 'KET']))
  const formats = await page.evaluate(() => window.desktopApi.inspectClipboard())
  expect(formats).toContain('CF_ENHMETAFILE')
  expect(formats).not.toContain('CF_UNICODETEXT')
  expect(formats).not.toContain('MOL')
  expect(formats).not.toContain('SMILES')
  expect(formats).not.toContain('SDF')
  const reactionKet = await page.evaluate(() => window.desktopApi.readKetClipboard())
  expect(reactionKet).toContain('"type": "arrow"')
  const alert = page.getByRole('alert')
  await expect(alert).toHaveCount(1)
  await expect(alert).toContainText(/已复制可编辑对象|当前无法使用 OLE 编辑，本次已复制为静态矢量图，双击不能编辑。/)
})

test('keeps Ctrl+C as plain text copy in text editing fields', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.dataset.testid = 'clipboard-text-input'
    input.value = '普通文本'
    document.body.append(input)
    input.focus()
    input.select()
  })
  await pressCtrlC(app)

  await expect
    .poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()))
    .toContain('CF_UNICODETEXT')
  const formats = await page.evaluate(() => window.desktopApi.inspectClipboard())
  expect(formats).not.toContain('CF_ENHMETAFILE')
  expect(formats).not.toContain('KET')

  await page.getByTestId('clipboard-text-input').fill('')
  await pressCtrlV(app)
  await expect.poll(() => page.getByTestId('clipboard-text-input').inputValue()).toBe('普通文本')
})

test('preserves the vector aspect ratio after real Word and PowerPoint OLE paste', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const ratioDocument = path.join(testDirectory, 'ratio.mold')
  await mockSaveDialog(app, ratioDocument)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('ratio.mold - 分子设计（MolDesign）')
  const ratioSvg = strFromU8(unzipSync(await readFile(ratioDocument))['previews/preview.svg'])
  const svgWidth = Number(/width="([0-9.]+)"/.exec(ratioSvg)?.[1])
  const svgHeight = Number(/height="([0-9.]+)"/.exec(ratioSvg)?.[1])
  const svgRatio = svgWidth / svgHeight
  const editor = page.locator('[data-ketcher-editor]:visible')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await editor.getByTestId('ketcher-canvas').click({ position: { x: 40, y: 40 } })
  await pressCtrlC(app)
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), {
    timeout: 30_000,
  }).toContain('Embed Source')
  const emf = await page.evaluate(() => window.desktopApi.inspectEmf())
  console.log('EMF physical frame', emf)
  const emfRatio = emf.frameWidth / emf.frameHeight
  expect(Math.abs(emfRatio / svgRatio - 1)).toBeLessThan(0.04)

  for (const host of ['powerpoint', 'word'] as const) {
    await pressCtrlC(app)
    await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), {
      timeout: 30_000,
    }).toContain('Embed Source')
    const result = spawnSync('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.resolve('tests/native/Test-MolDesignOleClipboard.ps1'),
      '-OutputDirectory', testDirectory, '-OfficeHost', host,
    ], { timeout: 90_000, encoding: 'utf8' })
    console.log(`${host} native output:\n${result.stdout}\n${result.stderr}`)
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const documentPath = path.join(testDirectory, `moldesign-ole-clipboard-${host}.${host === 'word' ? 'docx' : 'pptx'}`)
    const inspection = await page.evaluate(
      ({ host, documentPath }) => window.desktopApi.inspectOffice(host, documentPath),
      { host, documentPath },
    )
    expect(inspection[host === 'word' ? 'inlineShapes' : 'shapes']).toBe(1)
    if (host === 'word') expect(inspection.progId).toBe('MolDesign.Document.1')
    const shapeRatio = Number(inspection.width) / Number(inspection.height)
    expect(Math.abs(shapeRatio / svgRatio - 1)).toBeLessThan(0.04)
    const expectedWidthPoints = svgWidth * 72 / 96
    const widthError = Math.abs(Number(inspection.width) / expectedWidthPoints - 1)
    console.log(`${host} physical size`, { svgWidth, svgHeight, width: inspection.width, height: inspection.height, expectedWidthPoints, widthError })
    expect(widthError).toBeLessThanOrEqual(0.1)
  }
})

test('embeds .mold as an OLE Package in Word and PowerPoint', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  const moldPath = path.join(testDirectory, 'office.mold')
  const wordPath = path.join(testDirectory, 'word.docx')
  const powerPointPath = path.join(testDirectory, 'powerpoint.pptx')

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await mockSaveDialog(app, moldPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('office.mold - 分子设计（MolDesign）')

  await mockSaveDialog(app, wordPath)
  await clickMenu(app, 'office-insert-word')
  await expect
    .poll(() =>
      page
        .evaluate((target) => window.desktopApi.inspectOffice('word', target), wordPath)
        .catch((error: unknown) => ({ error: String(error) })),
    { timeout: 90_000 },
    )
    .toMatchObject({ inlineShapes: 1, progId: 'Package' })

  await mockSaveDialog(app, powerPointPath)
  await clickMenu(app, 'office-insert-powerpoint')
  await expect
    .poll(() =>
      page
        .evaluate((target) => window.desktopApi.inspectOffice('powerpoint', target), powerPointPath)
        .catch((error: unknown) => ({ error: String(error) })),
    { timeout: 90_000 },
    )
    .toMatchObject({ shapes: 1, progId: 'Package' })
})

test('preserves complete styles and the original OLE object through Word and PowerPoint cancel editing', async () => {
  test.setTimeout(300_000)
  const { app, page } = await launchApp()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  for (const mode of ['本体颜色', '区域高亮', '填充环']) {
    await page.getByRole('button', { name: '颜色', exact: true }).click()
    if (mode !== '本体颜色') await page.getByRole('button', { name: mode, exact: true }).click()
    else await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
    await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  }
  await expect(page.locator('.mold-ring-fill')).toHaveCount(1)
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 260, bounds!.y + 180)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 500, bounds!.y + 360, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)

  for (const host of ['word', 'powerpoint'] as const) {
    await pressCtrlC(app)
    await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), {
      timeout: 30_000,
    }).toContain('Embed Source')
    const previousWindows = new Set(app.windows())
    const child = spawn('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.resolve('tests/native/Test-MolDesignOfficeStyleRoundtrip.ps1'),
      '-OutputDirectory', testDirectory, '-OfficeHost', host,
    ], {
      windowsHide: true,
      env: {
        ...process.env,
        MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
        MOLDESIGN_DIALOG_BACKEND: 'electron',
        MOLDESIGN_OLE_NO_UI: '0',
      },
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString('utf8') })
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString('utf8') })
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`${host} style roundtrip failed (${code}): ${output}`)))
    })
    void done.catch(() => undefined)
    let olePage: Page | undefined
    try {
      await expect.poll(async () => {
        olePage = app.windows().find((candidate) => !previousWindows.has(candidate) && !candidate.isClosed())
        return olePage ? await olePage.title() : ''
      }, { timeout: 45_000 }).toContain('Office 分子对象')
      if (!olePage) throw new Error('未找到 Office 编辑窗口')
      await olePage.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
      await expect(olePage.locator('.bracket-path')).toHaveCount(2)
      await expect(olePage.locator('.mold-ring-fill')).toHaveCount(1)
      expect(await olePage.locator('[data-atom-id="0"]').evaluate((node) => (node as HTMLElement).style.color)).toBe('rgb(26, 115, 232)')
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
      })
      await olePage.evaluate(() => window.close())
      await writeFile(path.join(testDirectory, `styled-${host}.ready`), 'ready', 'utf8')
      await done
    } catch (error) {
      console.log(`${host} style native output:\n${output}`)
      console.log(`${host} style windows`, await Promise.all(app.windows().map(async (candidate) => ({
        title: await candidate.title(),
        alerts: await candidate.locator('[role="alert"]').allTextContents(),
      }))))
      if (child.exitCode === null) child.kill()
      await writeFile(path.join(testDirectory, `styled-${host}.ready`), 'ready', 'utf8')
      throw error
    }

    const result = JSON.parse(await readFile(path.join(testDirectory, `styled-${host}-result.json`), 'utf8')) as {
      DocumentPath: string
      BeforePayload: string
      AfterPayload: string
      Width: number
      Height: number
      AfterWidth: number
      AfterHeight: number
    }
    console.log(`${host} style dimensions`, result)
    const inspector = path.resolve('resources/ole/x64/MolDesign.OleStorageInspect.exe')
    const before = execFileSync(inspector, [result.BeforePayload], { encoding: 'utf8' }).trim()
    const after = execFileSync(inspector, [result.AfterPayload], { encoding: 'utf8' }).trim()
    expect(after).toBe(before)
    const embedded = before.startsWith('"') ? JSON.parse(before) as string : before
    const container = decodeOleContainer(embedded)
    expect(container).not.toBeNull()
    const containerBytes = moldBase64ToBytes(container!)
    const parsed = parseMoldContainer(containerBytes)
    const previewSvg = strFromU8(unzipSync(containerBytes)['previews/preview.svg'])
    expect(parsed.styling?.atoms[0]).toBe('#1A73E8')
    expect(parsed.highlights?.some((highlight) => highlight.kind === 'glow')).toBe(true)
    expect(parsed.highlights?.some((highlight) => highlight.kind === 'ring')).toBe(true)
    expect(parsed.brackets).toHaveLength(1)
    expect(previewSvg).toContain('mold-visual-glow')
    expect(previewSvg).toContain('mold-ring-fill')
    expect(previewSvg).toContain('bracket-path')
    expect(previewSvg).not.toContain('data-bracket-selected')
    expect(Math.abs((result.AfterWidth / result.AfterHeight) / (result.Width / result.Height) - 1)).toBeLessThan(0.01)
    const svgWidth = /width="([0-9.]+)"/.exec(previewSvg)?.[1]
    const svgHeight = /height="([0-9.]+)"/.exec(previewSvg)?.[1]
    const svgRatio = Number(svgWidth) / Number(svgHeight)
    expect(Math.abs((result.Width / result.Height) / svgRatio - 1)).toBeLessThan(0.04)
    const inspection = await page.evaluate(
      ({ host, documentPath }) => window.desktopApi.inspectOffice(host, documentPath),
      { host, documentPath: result.DocumentPath },
    )
    expect(inspection[host === 'word' ? 'inlineShapes' : 'shapes']).toBe(1)
  }
})


test('static OLE fallback keeps high-DPI Word dimensions and reports diagnostics once', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp({ MOLDESIGN_OLE_FORCE_FAILURE: '1' })
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const moldPath = path.join(testDirectory, 'static-fallback.mold')
  await mockSaveDialog(app, moldPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('static-fallback.mold - 分子设计（MolDesign）')
  const preview = strFromU8(unzipSync(await readFile(moldPath))['previews/preview.svg'])
  const svgWidth = Number(/width="([0-9.]+)"/.exec(preview)?.[1])
  await page.keyboard.press('Control+C')
  await expect(page.getByRole('alert')).toContainText('本次已复制为静态矢量图', { timeout: 30_000 })
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard())).not.toContain('Embed Source')
  const diagnostic = await readFile(path.join(testDirectory, 'user-data', 'moldesign-office-diagnostic.log'), 'utf8')
  expect(diagnostic).toContain('OLE retries=3')
  expect(diagnostic).toContain('测试注入：OLE 服务不可用')

  const documentPath = path.join(testDirectory, 'static-high-dpi.docx')
  const helperPath = process.env.MOLDESIGN_EXECUTABLE
    ? path.join(path.dirname(process.env.MOLDESIGN_EXECUTABLE), 'resources', 'office', 'MolDesign.Office.exe')
    : path.resolve('resources', 'office', 'MolDesign.Office.exe')
  const requestPath = path.join(testDirectory, 'static-word-request.json')
  await writeFile(requestPath, JSON.stringify({ DocumentPath: documentPath }), 'utf8')
  execFileSync(helperPath, ['paste-word', requestPath], { timeout: 60_000 })
  const inspection = await page.evaluate((target) => window.desktopApi.inspectOffice('word', target), documentPath)
  expect(inspection.inlineShapes).toBe(1)
  const expectedWidthPoints = svgWidth * 72 / 96
  expect(Math.abs(Number(inspection.width) / expectedWidthPoints - 1)).toBeLessThanOrEqual(0.1)
})

test('S02-04 rejects unauthorized office insert paths without side effects', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  const directory = path.join(testDirectory, 's02-04-authorization')
  await rm(directory, { recursive: true, force: true })
  await mkdir(directory, { recursive: true })
  const documentPath = path.join(directory, 'unauthorized.docx')
  const moleculePath = path.join(directory, 'unauthorized.mold')
  const payload = { host: 'word' as const, documentPath, moleculePath }

  // 双路径都未授权：主进程拒绝，inline helper 不得启动，目标文件不得被创建。
  await expect(page.evaluate(
    (request) => window.desktopApi.insertOffice(request),
    payload,
  )).rejects.toThrow('未授权的 Office 目标文档路径')
  expect(existsSync(documentPath)).toBe(false)
  expect(existsSync(moleculePath)).toBe(false)

  // 只授权目标文档（用户经对话框选择）：分子路径仍未授权，必须继续拒绝且无副作用。
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
  }, documentPath)
  await page.evaluate(() => window.desktopApi.saveFileDialog('target.docx', []))
  await expect(page.evaluate(
    (request) => window.desktopApi.insertOffice(request),
    payload,
  )).rejects.toThrow('未授权的分子文档路径')
  expect(existsSync(documentPath)).toBe(false)
})
