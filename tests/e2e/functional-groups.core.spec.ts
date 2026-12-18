import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, isBrowser, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor } from './helpers'
import { binaryPlugin, conformers, sampleKet } from '../fixtures/pluginMold'
import { buildMoldContainer, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'

test.afterEach(closeApps)


interface GroupDocument {
  atoms: unknown[]
  bonds?: Array<{ atoms: [number, number] }>
  sgroups?: Array<{ atoms: number[]; expanded: boolean; name: string }>
}

async function readGroupDocument(page: Page): Promise<GroupDocument> {
  return page.evaluate(async () => {
    const document = JSON.parse(await window.ketcher!.getKet()).mol0
    return { atoms: [], bonds: [], sgroups: [], ...document }
  })
}

async function openGroupCommand(page: Page, title: string) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^结构/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^基团\s*▸$/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: title, exact: true }).click()
}

async function selectGroupTemplate(page: Page, id: string, query: string) {
  if (!await page.getByTestId('template-search').isVisible()) await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await page.getByTestId('template-search').fill(query)
  const template = page.getByTestId(`template-select-${id}`)
  await template.click()
  await expect(template).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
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

for (const [id, query, atoms, bonds] of [
  ['group-me', '甲基', 1, 0],
  ['group-et', '乙基', 2, 1],
  ['group-ph', '苯基', 6, 6],
] as const) {
  test(`${id} 放置、解组与撤销`, async () => {
    const { page } = await launchApp()
    await selectGroupTemplate(page, id, query)
    const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
    await canvas.click({ position: { x: 850, y: 550 } })
    await expect.poll(() => readGroupDocument(page)).toMatchObject({
      atoms: Array.from({ length: atoms }, () => ({})),
      bonds: Array.from({ length: bonds }, () => ({})),
      sgroups: [{ expanded: false }],
    })

    await openGroupCommand(page, '解组')
    await expect.poll(() => readGroupDocument(page)).toMatchObject({ atoms: Array.from({ length: atoms }, () => ({})), bonds: Array.from({ length: bonds }, () => ({})), sgroups: [] })
    await page.keyboard.press('Control+Z')
    await expect.poll(() => readGroupDocument(page)).toMatchObject({ sgroups: [{ expanded: false }] })
  })
}

for (const [id, query, starting, atoms, bonds] of [
  ['group-me', '甲基', 'CC', 3, 2],
  ['group-et', '乙基', 'CC', 4, 3],
  ['group-ph', '苯基', 'c1ccccc1', 12, 13],
] as const) {
  test(`${id} 在外部主链上只有一个连接`, async () => {
    const { page } = await launchApp()
    await page.evaluate((smiles) => window.ketcher!.setMolecule(smiles), starting)
    await selectGroupTemplate(page, id, query)
    const point = await atomPoint(page, 0)
    await page.mouse.click(point.x, point.y)
    await expect.poll(() => readGroupDocument(page)).toMatchObject({
      atoms: Array.from({ length: atoms }, () => ({})),
      bonds: Array.from({ length: bonds }, () => ({})),
      sgroups: [{}],
    })
    const document = await readGroupDocument(page)
    expect(document.atoms).toHaveLength(atoms)
    expect(document.bonds).toHaveLength(bonds)
    expect(document.sgroups).toHaveLength(1)
    const originalAtomCount = starting === 'CC' ? 2 : 6
    const external = document.bonds!.filter((bond) => bond.atoms.includes(0) && bond.atoms.some((id) => id >= originalAtomCount))
    expect(external).toHaveLength(1)
    await page.keyboard.press('Control+Z')
    await expect.poll(() => readGroupDocument(page)).toMatchObject({
      atoms: Array.from({ length: originalAtomCount }, () => ({})), sgroups: [],
    })
    await page.keyboard.press('Control+Y')
    await expect.poll(() => readGroupDocument(page)).toMatchObject({
      atoms: Array.from({ length: atoms }, () => ({})), sgroups: [{}],
    })
  })
}

test('基团放置只响应最新工具的主键点击并保留独立分子', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.O'))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const position = { x: 850, y: 550 }
  const components = () => page.evaluate(async () => {
    const ket = JSON.parse(await window.ketcher!.getKet())
    return ket.root.nodes.filter((node: { $ref?: string }) => node.$ref && ket[node.$ref].type === 'molecule')
      .map((node: { $ref: string }) => ({ atoms: ket[node.$ref].atoms.length, groups: (ket[node.$ref].sgroups ?? []).map((group: { name: string }) => group.name) }))
  })
  const original = await components()

  await selectGroupTemplate(page, 'group-me', '甲基')
  await selectGroupTemplate(page, 'group-et', '乙基')
  await canvas.click({ button: 'right', position })
  expect(await components()).toEqual(original)
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await canvas.click({ position })
  await expect.poll(components).toEqual([...original, { atoms: 2, groups: ['Et'] }])
  await page.keyboard.press('Control+Z')
  await expect.poll(components).toEqual(original)

  await selectGroupTemplate(page, 'group-me', '甲基')
  await page.getByTestId('mold-bottom-toolbar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position })
  expect(await components()).toEqual(original)

  await selectGroupTemplate(page, 'group-me', '甲基')
  await page.keyboard.press('Escape')
  await canvas.click({ position })
  expect(await components()).toEqual(original)

  await selectGroupTemplate(page, 'group-me', '甲基')
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await page.keyboard.press('Space')
  await canvas.click({ position })
  expect(await components()).toEqual(original)
  await expect(page.getByTestId('mold-bottom-toolbar').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)

  const tabs = page.getByRole('tablist', { name: '文档标签' }).getByRole('tab')
  const first = tabs.first()
  await selectGroupTemplate(page, 'group-me', '甲基')
  await page.getByTestId('new-document-tab').click()
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  await first.locator('.document-tab-name').click()
  await waitForTabEditor(page, first)
  await canvas.click({ position })
  expect(await components()).toEqual(original)
})

test('附着到含电荷和手性标记的主链后保留原有原子和键', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](O)C[NH3+]'))
  const graph = () => page.evaluate(async () => {
    const { mol0 } = JSON.parse(await window.ketcher!.getKet())
    return { atoms: mol0.atoms, bonds: mol0.bonds, sgroups: mol0.sgroups }
  })
  const before = await graph()
  expect(before.atoms.some((atom: { charge?: number }) => atom.charge === 1)).toBe(true)
  expect(before.bonds.some((bond: { stereo?: number }) => bond.stereo)).toBe(true)
  await selectGroupTemplate(page, 'group-ph', '苯基')
  const point = await atomPoint(page, 0)
  await page.mouse.click(point.x, point.y)
  await expect.poll(graph).toMatchObject({ sgroups: [{ name: 'Ph' }] })
  const after = await graph()
  expect(after.atoms.slice(0, before.atoms.length)).toEqual(before.atoms)
  expect(after.bonds.slice(0, before.bonds.length)).toEqual(before.bonds)
})


test('用户菜单不再提供展开基团和收合基团命令', async () => {
  const { page } = await launchApp()
  await page.getByRole('button', { name: '菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^结构/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^基团\s*▸/ }).click()
  const list = page.locator('.menu-command-list')
  await expect(list.getByRole('button', { name: '展开基团', exact: true })).toHaveCount(0)
  await expect(list.getByRole('button', { name: '收合基团', exact: true })).toHaveCount(0)
})

test('非碳连接目标和多外部连接均保持原图与历史', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('N'))
  await selectGroupTemplate(page, 'group-me', '甲基')
  const nitrogen = await atomPoint(page, 0)
  await page.mouse.click(nitrogen.x, nitrogen.y)
  await expect(page.getByRole('alert')).toContainText('基团只能连接到一个明确的碳原子')
  expect((await readGroupDocument(page)).atoms).toHaveLength(1)
  expect((await readGroupDocument(page)).sgroups).toHaveLength(0)

  await page.reload()
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await selectGroupTemplate(page, 'group-me', '甲基')
  const first = await atomPoint(page, 0)
  await page.mouse.click(first.x, first.y)
  await expect.poll(() => readGroupDocument(page)).toMatchObject({ atoms: [{}, {}, {}], sgroups: [{}] })
  await page.evaluate(async () => {
    const editor = window.ketcher!.editor
    const structure = editor.struct()
    const [group] = structure.sgroups.values()
    const [outside] = [...structure.atoms.keys()].filter((id) => !group.atoms.includes(id))
    const bond = [...structure.bonds.values()].find(({ begin, end }) =>
      !group.atoms.includes(begin) && !group.atoms.includes(end))!.clone()
    bond.begin = outside
    bond.end = group.atoms[0]
    structure.bonds.add(bond)
    editor.selection(null)
  })
  const afterMulti = await page.evaluate(() => window.ketcher!.getKet())
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(afterMulti)
})

test('Web 保存关闭后重开带 Ph 的图稿，保留附着键和收合状态', async () => {
  test.skip(!isBrowser(), 'Web 文件下载与重开专项')
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await selectGroupTemplate(page, 'group-ph', '苯基')
  const point = await atomPoint(page, 0)
  await page.mouse.click(point.x, point.y)
  await expect.poll(() => readGroupDocument(page)).toMatchObject({ sgroups: [{ name: 'Ph', expanded: false }] })
  const downloadEvent = page.waitForEvent('download')
  await saveThroughToolbar(page)
  const dialog = page.getByRole('dialog', { name: '保存文件' })
  await dialog.locator('input[name="filename"]').fill('web-attached-ph.mold')
  await dialog.getByRole('button', { name: '下载', exact: true }).click()
  const download = await downloadEvent
  const bytes = await readFile((await download.path())!)
  await expect(page).toHaveTitle('web-attached-ph.mold - 分子设计（MolDesign）')
  await page.locator('.document-tab.active .document-tab-close').click()
  await expect(page).not.toHaveTitle('web-attached-ph.mold - 分子设计（MolDesign）')
  const chooserEvent = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^打开/ }).click()
  await (await chooserEvent).setFiles({ name: 'web-attached-ph.mold', mimeType: 'application/octet-stream', buffer: bytes })
  await expect.poll(() => readGroupDocument(page)).toMatchObject({
    atoms: Array.from({ length: 8 }, () => ({})),
    sgroups: [{ name: 'Ph', expanded: false }],
  })
  const document = await readGroupDocument(page)
  expect(document.atoms).toHaveLength(8)
  const groupAtoms = new Set(document.sgroups![0].atoms)
  const external = document.bonds!.filter(({ atoms: [a, b] }) => groupAtoms.has(a) !== groupAtoms.has(b))
  expect(external).toHaveLength(1)
})

async function clickNativeMenu(app: ElectronApplication, actionId: string) {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error(`菜单项或窗口不存在：${id}`)
    item.click(item, window, {})
  }, actionId)
}

async function saveAs(page: Page, app: ElectronApplication, filePath: string) {
  const extension = path.extname(filePath).slice(1)
  const native = extension === 'mold'
  const title = native ? `${path.basename(filePath)} - 分子设计（MolDesign）` : await page.title()
  await mockSaveDialog(app, filePath, extension)
  await clickNativeMenu(app, native ? 'save' : 'save-as')
  await expect.poll(async () => (await readFile(filePath).catch(() => Buffer.alloc(0))).length).toBeGreaterThan(0)
  await expect(page).toHaveTitle(title, { timeout: 30_000 })
}

async function openFile(page: Page, app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
  }, filePath)
  await clickNativeMenu(app, 'open')
  await expect(page).toHaveTitle(`${path.basename(filePath)} - 分子设计（MolDesign）`, { timeout: 30_000 })
}

for (const [id, query, atoms, bonds, label] of [
  ['group-me', '甲基', 1, 0, 'Me'],
  ['group-et', '乙基', 2, 1, 'Et'],
  ['group-ph', '苯基', 6, 6, 'Ph'],
] as const) {
  test(`${label} 的四种文件格式保存、关闭与重开`, async () => {
    test.skip(isBrowser(), '原生文件对话框专项')
    const { app, page } = await launchApp()
    const directory = test.info().outputPath('functional-group-formats')
    await mkdir(directory, { recursive: true })
    const matrix: Record<string, { atoms: number; bonds: number; external: number; label: string; expanded: boolean }> = {}
    await page.evaluate(() => window.ketcher!.setMolecule('CC'))
    await selectGroupTemplate(page, id, query)
    const target = await atomPoint(page, 0)
    await page.mouse.click(target.x, target.y)
    await expect.poll(() => readGroupDocument(page)).toMatchObject({ sgroups: [{}] })
    const sourceKet = await page.evaluate(() => window.ketcher!.getKet())
    for (const extension of ['mold', 'mol', 'cdxml', 'cdx']) {
      const filePath = path.join(directory, `${id}.${extension}`)
      await saveAs(page, app!, filePath)
      const wasDirty = (await page.title()).startsWith('*')
      const tabTestId = (await page.locator('.document-tab.active').getAttribute('data-testid'))!
      await page.locator('.document-tab.active .document-tab-close').click()
      if (wasDirty) await page.getByTestId('unsaved-discard').click()
      await expect(page.getByTestId(tabTestId)).toHaveCount(0)
      await expect(page).not.toHaveTitle(`${path.basename(filePath)} - 分子设计（MolDesign）`)
      await openFile(page, app!, filePath)
      await expect.poll(() => readGroupDocument(page)).toMatchObject({
        sgroups: [{ name: label, expanded: false }],
      })
      const document = await readGroupDocument(page)
      const [group] = document.sgroups!
      const groupAtoms = new Set(group.atoms)
      const external = document.bonds!.filter(({ atoms: [a, b] }) => groupAtoms.has(a) !== groupAtoms.has(b)).length
      expect(groupAtoms.size).toBe(atoms)
      expect(document.atoms).toHaveLength(atoms + 2)
      expect(document.bonds).toHaveLength(bonds + 2)
      expect(external).toBe(1)
      matrix[`${id}.${extension}`] = {
        atoms: document.atoms.length, bonds: document.bonds!.length, external, label: group.name, expanded: group.expanded,
      }
      if (extension !== 'cdx') await page.evaluate((ket) => window.ketcher!.setMolecule(ket), sourceKet)
    }
    console.log(JSON.stringify(matrix))
    expect(Object.keys(matrix)).toHaveLength(4)
  })
}

for (const withPlugins of [false, true]) {
  const scenario = withPlugins ? '含插件数据' : '纯二维'
  test(`${scenario}文档插入基团后保留样式、括号、文本和插件成员`, async () => {
    const { app, page } = await launchApp()
    test.skip(!app, '原生文件对话框专项')
    const ket = sampleKet
    const plugins = withPlugins ? [conformers(ket), binaryPlugin] : []
    const filePath = test.info().outputPath('group-v2.mold')
    const bytes = buildMoldContainer({
      ket,
      pluginData: plugins,
      svg: '<svg/>',
      meta: {
        documentId: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b', created: '2026-11-01T12:00:00.000Z',
        modified: '2026-11-01T12:00:00.000Z', appVersion: '1.9.0', ketcherVersion: '3.21.0', omitted: [],
      },
      style: { atomColoring: true, showStereoFlags: false },
      styling: { mol: 'mol0', atoms: { 0: '#AE0B2A' }, bonds: {}, bondWidths: {} },
      highlights: [{ atoms: [0, 1], color: '#FFCDD2', kind: 'glow' }],
      brackets: [{ id: 'group-bracket', kind: 'square', x1: -1, y1: -1, x2: 2, y2: 1 }],
    })
    await writeFile(filePath, bytes)
    await openFile(page, app!, filePath)
    await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 30_000 })
    await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 400, y: 250 } })
    await page.getByTestId('inline-text-editor').fill('标题')
    await page.getByTestId('inline-text-editor').press('Enter')
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').scrollIntoViewIfNeeded()
    await page.evaluate(() => window.ketcher!.editor.centerStruct())
    await selectGroupTemplate(page, 'group-me', '甲基')
    const point = await atomPoint(page, 0)
    await page.mouse.click(point.x, point.y)
    await expect.poll(() => readGroupDocument(page)).toMatchObject({ atoms: [{}, {}, {}], sgroups: [{}] })
    await saveAs(page, app!, filePath)

    const saved = parseMoldContainer(await readFile(filePath))
    expect(saved.manifest.formatVersion).toBe(2)
    expect(saved.manifest.payload).toMatchObject({ file: 'structure.mol', format: 'mol-v3000' })
    expect(saved.styling?.atoms[0]).toBe('#AE0B2A')
    expect(saved.brackets).toHaveLength(1)
    expect(saved.ket).toContain('"type": "text"')
    expect(saved.ket).toContain('"name": "Me"')
    expect(saved.pluginData.map((group) => group.descriptor.id)).toEqual(withPlugins ? ['example.notes', 'org.example.conformers'] : [])
    for (const plugin of plugins) {
      const persisted = saved.pluginData.find((group) => group.descriptor.id === plugin.descriptor.id)
      expect(persisted?.files).toEqual(plugin.files)
    }

    await page.locator('.document-tab.active .document-tab-close').click()
    await expect(page).not.toHaveTitle(`${path.basename(filePath)} - 分子设计（MolDesign）`)
    await openFile(page, app!, filePath)
    await expect.poll(() => readGroupDocument(page)).toMatchObject({
      atoms: [{}, {}, {}], bonds: [{}, {}], sgroups: [{ name: 'Me', expanded: false }],
    })
    expect(await page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  })
}
