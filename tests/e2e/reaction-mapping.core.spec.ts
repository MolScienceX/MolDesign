import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
type ChemicalMimeType = Parameters<NonNullable<Window['ketcher']>['structService']['automap']>[0]['output_format']
import { closeApps, launchApp, mockSaveDialog, saveThroughToolbar, expectTitleAfterSave, closeTab } from './helpers'

test.afterEach(closeApps)

test('standalone 自动映射模式离线能力试验', async () => {
  const { page } = await launchApp()
  const result = await page.evaluate(async () => {
    const ketcher = window.ketcher!
    await ketcher.setMolecule('CCO>>CC=O')
    const ket = await ketcher.getKet()
    const result: Record<string, unknown> = {}
    for (const mode of ['keep', 'discard', 'alter', 'clear'] as const) {
      const response = await ketcher.structService.automap({ struct: ket, mode, output_format: 'chemical/x-indigo-ket' as ChemicalMimeType })
      result[mode] = JSON.parse(response.struct)
    }
    return result
  })
  console.log(JSON.stringify(result))
  expect(result.keep).toHaveProperty('root')
})

test('自动映射 keep 保留已有编号，clear 清空已有编号', async () => {
  const { page } = await launchApp()
  const result = await page.evaluate(async () => {
    const ketcher = window.ketcher!
    await ketcher.setMolecule('CCO>>CC=O')
    const first = await ketcher.structService.automap({ struct: await ketcher.getKet(), mode: 'keep', output_format: 'chemical/x-indigo-ket' as ChemicalMimeType })
    const seeded = JSON.parse(first.struct)
    for (const ref of ['mol0', 'mol1']) {
      seeded[ref].atoms.forEach((atom: { mapping?: number }, index: number) => { atom.mapping = 7 + index })
    }
    const result: Record<string, unknown> = {}
    for (const mode of ['keep', 'discard', 'alter', 'clear'] as const) {
      const response = await ketcher.structService.automap({ struct: JSON.stringify(seeded), mode, output_format: 'chemical/x-indigo-ket' as ChemicalMimeType })
      result[mode] = JSON.parse(response.struct)
    }
    return result
  })
  console.log(JSON.stringify(result))
  expect(result.keep).toMatchObject({
    mol0: { atoms: [{ mapping: 7 }, { mapping: 8 }, { mapping: 9 }] },
    mol1: { atoms: [{ mapping: 7 }, { mapping: 8 }, { mapping: 9 }] },
  })
  expect(JSON.stringify(result.clear)).not.toContain('"mapping"')
})

async function openReactionCommand(page: Page, title: string) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^结构/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^反应\s*▸$/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: title, exact: true }).click()
}

async function readMappings(page: Page): Promise<number[][]> {
  return page.evaluate(async () => {
    const ket = JSON.parse(await window.ketcher!.getKet()) as Record<string, {
      atoms: Array<{ mapping?: number }>
    }> & { root: { nodes: Array<{ $ref?: string }> } }
    return ket.root.nodes.filter((node) => node.$ref).map((node) => ket[node.$ref!].atoms.map((atom) => atom.mapping ?? 0))
  })
}

async function atomPoint(page: Page, index: number) {
  return page.evaluate((atomIndex) => {
    const struct = window.ketcher!.editor.struct()
    const atom = [...struct.atoms.values()][atomIndex]
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    const canvas = { x: atom.pp.x * render.options.microModeScale, y: atom.pp.y * render.options.microModeScale }
    return {
      x: rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom,
    }
  }, index)
}

async function mapAtomPair(page: Page, from: number, to: number) {
  const start = await atomPoint(page, from)
  const end = await atomPoint(page, to)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
}

test('菜单手动、自动、逐对取消及全部清除映射', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  await openReactionCommand(page, '手动映射')
  await mapAtomPair(page, 0, 3)
  await expect.poll(() => readMappings(page)).toEqual([[1, 0, 0], [1, 0, 0]])

  await openReactionCommand(page, '自动映射')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])
  await openReactionCommand(page, '取消映射')
  const first = await atomPoint(page, 0)
  await page.mouse.click(first.x, first.y)
  await expect.poll(() => readMappings(page)).toEqual([[0, 2, 3], [0, 2, 3]])

  await openReactionCommand(page, '清除全部映射')
  await expect.poll(() => readMappings(page)).toEqual([[0, 0, 0], [0, 0, 0]])
  expect(await page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
    arrows: window.ketcher!.editor.struct().rxnArrows.size,
  }))).toEqual({ atoms: 6, bonds: 4, arrows: 1 })
})

test('自动映射只修改现有原子的编号并保留标题、键和箭头', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 400, y: 250 } })
  await page.getByTestId('inline-text-editor').fill('反应标题')
  await page.getByTestId('inline-text-editor').press('Enter')
  const readWithoutMappings = () => page.evaluate(async () => {
    const ketcher = window.ketcher!
    const ket = JSON.parse(await ketcher.getKet())
    for (const node of Object.values(ket) as Array<{ atoms?: Array<{ mapping?: number }> }>) {
      node.atoms?.forEach((atom) => { delete atom.mapping })
    }
    return {
      ket,
      atoms: [...ketcher.editor.struct().atoms.keys()],
      bonds: [...ketcher.editor.struct().bonds.keys()],
      texts: ketcher.editor.struct().texts.size,
    }
  })
  const before = await readWithoutMappings()
  expect(before.texts).toBe(1)
  await page.evaluate(() => {
    const ketcher = window.ketcher!
    ketcher.setMolecule = async () => { throw new Error('映射不得重载画布') }
    const automap = ketcher.structService.automap.bind(ketcher.structService)
    ketcher.structService.automap = async (request) => {
      const result = await automap(request)
      const ket = JSON.parse(result.struct)
      for (const node of Object.values(ket) as Array<{ atoms?: Array<{ location: number[] }> }>) {
        node.atoms?.forEach(({ location }) => { location[0] += 0.00002 })
      }
      return { ...result, struct: JSON.stringify(ket) }
    }
  })
  await openReactionCommand(page, '自动映射')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])
  expect(await readWithoutMappings()).toEqual(before)
})

test('映射运算期间编辑同一画布后丢弃旧结果', async () => {
  const { page } = await launchApp()
  let start!: () => void
  const started = new Promise<void>((resolve) => { start = resolve })
  let release!: () => void
  const paused = new Promise<void>((resolve) => { release = resolve })
  await page.exposeFunction('pauseMapping', () => { start(); return paused })
  await page.evaluate(async () => {
    const ketcher = window.ketcher!
    await ketcher.setMolecule('CCO>>CC=O')
    const automap = ketcher.structService.automap.bind(ketcher.structService)
    ketcher.structService.automap = async (request) => {
      const result = await automap(request)
      await (window as unknown as { pauseMapping: () => Promise<void> }).pauseMapping()
      return result
    }
  })
  await openReactionCommand(page, '自动映射')
  await started
  await page.evaluate(() => window.ketcher!.setMolecule('N'))
  release()
  await openReactionCommand(page, '自动映射')
  await expect(page.getByRole('alert')).toContainText('请先绘制一条反应箭头')
  expect(await readMappings(page)).toEqual([[0]])
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)?.label)).toBe('N')
})

test('两侧原子数不同的反应保留未匹配原子和箭头', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O.N'))
  await openReactionCommand(page, '自动映射')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3], [0]])
  expect(await page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(1)
})

test('自动映射与清除各自只有一步撤销历史', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  await openReactionCommand(page, '自动映射')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])
  await page.keyboard.press('Control+Z')
  await expect.poll(() => readMappings(page)).toEqual([[0, 0, 0], [0, 0, 0]])
  await page.keyboard.press('Control+Y')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])

  await openReactionCommand(page, '清除全部映射')
  await expect.poll(() => readMappings(page)).toEqual([[0, 0, 0], [0, 0, 0]])
  await page.keyboard.press('Control+Z')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])
})

test('无箭头和多条反应拒绝修改原图', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await openReactionCommand(page, '自动映射')
  await expect(page.getByRole('alert')).toContainText('请先绘制一条反应箭头')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)

  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO>>CC=O')
    const struct = window.ketcher!.editor.struct()
    const first = struct.rxnArrows.get(0)!
    struct.rxnArrows.add(first)
  })
  await openReactionCommand(page, '自动映射')
  await expect(page.getByRole('alert')).toContainText('检测到多条反应')
  expect(await page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    arrows: window.ketcher!.editor.struct().rxnArrows.size,
  }))).toEqual({ atoms: 6, arrows: 2 })
})

async function clickNativeMenu(app: ElectronApplication, actionId: string) {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error(`菜单项或窗口不存在：${id}`)
    item.click(item, window, {})
  }, actionId)
}

async function openDocument(page: Page, app: ElectronApplication | undefined, filePath: string, bytes: Uint8Array, displayName: string) {
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, filePath)
    await clickNativeMenu(app, 'open')
  } else {
    const chooserEvent = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
    await (await chooserEvent).setFiles({ name: displayName, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) })
  }
  await expect(page).toHaveTitle(`${displayName} - 分子设计（MolDesign）`, { timeout: 30_000 })
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 30_000 })
}

async function saveAsRxn(page: Page, app: ElectronApplication | undefined, filePath: string): Promise<string> {
  if (app) {
    await mockSaveDialog(app, filePath, 'rxn')
    await clickNativeMenu(app, 'save-as')
    return filePath
  }
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '另存为 Ctrl+Shift+S' }).click()
  const dialog = page.getByRole('dialog', { name: '保存文件' })
  await expect(dialog).toBeVisible()
  const format = await dialog.locator('option').filter({ hasText: 'RXN' }).first().getAttribute('value')
  await dialog.locator('select').selectOption(format!)
  await dialog.locator('input[name="filename"]').fill(path.basename(filePath))
  await dialog.getByRole('button', { name: '下载', exact: true }).click()
  return (await (await downloadEvent).path())!
}

test('映射随 MOLD 关闭重开及 RXN 导出重读保持', async () => {
  const { app, page } = await launchApp()
  const directory = test.info().outputPath('mapping-roundtrip')
  await mkdir(directory, { recursive: true })
  const moldPath = path.join(directory, 'mapped-reaction.mold')
  const rxnPath = path.join(directory, 'mapped-reaction.rxn')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  await openReactionCommand(page, '自动映射')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])

  const downloadEvent = app ? undefined : page.waitForEvent('download')
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
    }, moldPath)
  }
  await saveThroughToolbar(page)
  let actualMoldPath = moldPath
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('mapped-reaction.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    actualMoldPath = (await (await downloadEvent!).path())!
  }
  await expectTitleAfterSave(page, 'mapped-reaction.mold')
  const moldBytes = await readFile(actualMoldPath)
  await closeTab(page, page.locator('.document-tab').first())
  await openDocument(page, app, actualMoldPath, moldBytes, 'mapped-reaction.mold')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])

  const actualRxnPath = await saveAsRxn(page, app, rxnPath)
  await expect.poll(() => readFile(actualRxnPath, 'utf8').catch(() => '')).toContain('$RXN')
  const rxnBytes = await readFile(actualRxnPath)
  expect(rxnBytes.toString('utf8')).toContain('$RXN')
  await openDocument(page, app, actualRxnPath, rxnBytes, 'mapped-reaction.rxn')
  await expect.poll(() => readMappings(page)).toEqual([[1, 2, 3], [1, 2, 3]])
  expect(await page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
    arrows: window.ketcher!.editor.struct().rxnArrows.size,
  }))).toEqual({ atoms: 6, bonds: 4, arrows: 1 })
})
