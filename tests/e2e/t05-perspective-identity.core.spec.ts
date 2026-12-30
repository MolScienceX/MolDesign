import { readFile, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, launchApp } from './helpers'
import { openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

interface KetAtom { label: string; location?: number[] }
interface KetBond { atoms: number[]; type: number }
interface KetSGroup { name: string; atoms: number[]; expanded?: boolean }
interface KetMolecule { type: string; atoms: KetAtom[]; bonds?: KetBond[]; sgroups?: KetSGroup[] }
interface StyleEntry {
  mol: string
  atoms: Record<string, string>
  bondWidths: Record<string, number>
}
interface MoldDisk {
  molecules: KetMolecule[]
  styling: { colorOverrides: StyleEntry[] }
}

async function readMold(file: string): Promise<MoldDisk> {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  const ket = JSON.parse(strFromU8(files['content.ket'])) as Record<string, unknown>
  const stylingText = strFromU8(files['styling.json'])
  return {
    molecules: Object.values(ket).filter((value): value is KetMolecule => {
      return typeof value === 'object' && value !== null && (value as { type?: string }).type === 'molecule'
    }),
    styling: stylingText.trim() ? JSON.parse(stylingText) as MoldDisk['styling'] : { colorOverrides: [] },
  }
}

function moleculeSemantics(molecules: KetMolecule[]) {
  return molecules.map((molecule) => {
    const points = molecule.atoms.map((atom) => atom.location ?? [0, 0, 0])
    const origin = points[0] ?? [0, 0, 0]
    const scale = molecule.bonds?.length
      ? Math.hypot(points[molecule.bonds[0].atoms[1]][0] - origin[0], points[molecule.bonds[0].atoms[1]][1] - origin[1]) || 1
      : 1
    return {
      labels: molecule.atoms.map((atom) => atom.label),
      relative: points.map((point) => [
        Number(((point[0] - origin[0]) / scale).toFixed(4)) || 0,
        Number(((point[1] - origin[1]) / scale).toFixed(4)) || 0,
      ]),
      groups: (molecule.sgroups ?? []).map((group) => ({
        name: group.name,
        members: group.atoms.map((id) => molecule.atoms[id]?.label),
        expanded: group.expanded === true,
      })),
    }
  })
}

function styleSemantics(disk: MoldDisk) {
  return disk.styling.colorOverrides.flatMap((entry) => {
    const molecule = disk.molecules.find((candidate, index) => `mol${index}` === entry.mol || index === Number(entry.mol.replace('mol', '')))
    if (!molecule) throw new Error(`样式引用了不存在的 ${entry.mol}`)
    return [{
      colors: Object.entries(entry.atoms).map(([id, color]) => ({ element: molecule.atoms[Number(id)]?.label, color })),
      widths: Object.entries(entry.bondWidths).map(([id, width]) => {
        const bond = molecule.bonds?.[Number(id)]
        return {
          ends: bond?.atoms.map((atom) => molecule.atoms[atom]?.label),
          type: bond?.type,
          width,
        }
      }),
    }]
  })
}

async function scene(page: Page) {
  return page.evaluate(() => {
    const editor = window.ketcher!.editor
    const struct = editor.struct()
    return {
      atoms: [...struct.atoms.entries()].map(([id, atom]) => ({ id, label: atom.label, x: atom.pp.x, y: atom.pp.y })),
      bonds: [...struct.bonds.entries()].map(([id, bond]) => ({ id, begin: bond.begin, end: bond.end, type: bond.type })),
      selection: editor.selection(),
    }
  })
}

async function atomPoint(page: Page, id: number) {
  return page.evaluate((atomId) => {
    const atom = window.ketcher!.editor.struct().atoms.get(atomId)!
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    return {
      x: rect.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, id)
}

async function deleteFirstFluorine(page: Page) {
  const current = await scene(page)
  const fluorine = current.atoms.find((atom) => atom.label === 'F')!
  const point = await atomPoint(page, fluorine.id)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.mouse.move(point.x - 15, point.y - 16)
  await page.mouse.down()
  await page.mouse.move(point.x + 16, point.y + 17, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(1)
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await scene(page)).atoms.length).toBe(current.atoms.length - 1)
}

async function selectEthylTemplate(page: Page) {
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await page.getByTestId('template-search').fill('乙基')
  const template = page.getByTestId('template-select-group-et')
  await template.click()
  await expect(template).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
}

async function openPerspective(page: Page, x: string, y: string) {
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill(x)
  await dialog.getByLabel('Y轴角度').fill(y)
  return dialog
}

function selectedSemantics(state: Awaited<ReturnType<typeof scene>>) {
  const selected = new Set(state.selection?.atoms ?? [])
  const byId = new Map(state.atoms.map((atom) => [atom.id, atom.label]))
  return {
    labels: state.atoms.filter((atom) => selected.has(atom.id)).map((atom) => atom.label).sort(),
    boundary: state.bonds.filter((bond) => selected.has(bond.begin) !== selected.has(bond.end))
      .map((bond) => [byId.get(bond.begin), byId.get(bond.end)]),
  }
}

async function prepareEthylScene(page: Page) {
  await page.evaluate(() => window.ketcher!.setMolecule('F.CCO'))
  await selectEthylTemplate(page)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 850, y: 550 } })
  await expect.poll(async () => (await scene(page)).atoms.length).toBe(6)
  await deleteFirstFluorine(page)
  const clean = await scene(page)
  expect(clean.atoms).toHaveLength(5)
  const ethanolIds = clean.atoms.slice(0, 3).map((atom) => atom.id)
  await page.evaluate((ids) => window.ketcher!.editor.selection({ atoms: ids }), ethanolIds)
}

test('删除前置 F 后预览另存、取消与重开都保留独立 Et 的真实成员', async ({}, info) => {
  const { page, app } = await launchApp()
  await prepareEthylScene(page)
  const files = Object.fromEntries(['base', 'during', 'cancel'].map((name) => [name, info.outputPath(`et-${name}.mold`)]))
  await saveMold(page, app, files.base)
  const base = await readMold(files.base)
  expect(base.molecules.map((molecule) => molecule.atoms.length)).toEqual([3, 2])
  expect(moleculeSemantics(base.molecules)[1].groups).toEqual([{ name: 'Et', members: ['C', 'C'], expanded: false }])

  const dialog = await openPerspective(page, '35', '-25')
  await saveMold(page, app, files.during, /^另存为/)
  const during = await readMold(files.during)
  expect(moleculeSemantics(during.molecules)).toEqual(moleculeSemantics(base.molecules))
  await dialog.getByRole('button', { name: '关闭' }).click()
  await saveMold(page, app, files.cancel, /^另存为/)
  expect(moleculeSemantics((await readMold(files.cancel)).molecules)).toEqual(moleculeSemantics(base.molecules))

  await openFile(page, app, files.during)
  const reopened = JSON.parse(await page.evaluate(() => window.ketcher!.getKet())) as Record<string, unknown>
  const reopenedMolecules = Object.values(reopened).filter((value): value is KetMolecule => {
    return typeof value === 'object' && value !== null && (value as { type?: string }).type === 'molecule'
  })
  expect(moleculeSemantics(reopenedMolecules)).toEqual(moleculeSemantics(base.molecules))
  await writeFile(info.outputPath('et-identity.json'), JSON.stringify({
    base: moleculeSemantics(base.molecules),
    during: moleculeSemantics(during.molecules),
    reopened: moleculeSemantics(reopenedMolecules),
  }, null, 2))
})

test('Et 在透视完成、撤销和重做后保持组名、收合状态及碳成员', async ({}, info) => {
  const { page, app } = await launchApp()
  await prepareEthylScene(page)
  const initialKet = JSON.parse(await page.evaluate(() => window.ketcher!.getKet())) as Record<string, unknown>
  const initialMolecules = Object.values(initialKet).filter((value): value is KetMolecule => {
    return typeof value === 'object' && value !== null && (value as { type?: string }).type === 'molecule'
  })
  const dialog = await openPerspective(page, '35', '-25')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  const files = Object.fromEntries(['done', 'undo', 'redo'].map((name) => [name, info.outputPath(`et-${name}.mold`)]))
  await saveMold(page, app, files.done)
  const done = await readMold(files.done)
  expect(moleculeSemantics(done.molecules).map((molecule) => molecule.groups)).toEqual(moleculeSemantics(initialMolecules).map((molecule) => molecule.groups))
  await page.keyboard.press('Control+z')
  await saveMold(page, app, files.undo, /^另存为/)
  expect(moleculeSemantics((await readMold(files.undo)).molecules)).toEqual(moleculeSemantics(initialMolecules))
  await page.keyboard.press('Control+y')
  await saveMold(page, app, files.redo, /^另存为/)
  expect(moleculeSemantics((await readMold(files.redo)).molecules).map((molecule) => molecule.groups))
    .toEqual(moleculeSemantics(done.molecules).map((molecule) => molecule.groups))
})

test('透视撤销重做只移动目标原子并保留氧着色、键宽和完整选区', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('F.CCOc1ccccc1.CN'))
  await deleteFirstFluorine(page)
  const clean = await scene(page)
  expect(clean.atoms).toHaveLength(11)
  const oxygen = clean.atoms.find((atom) => atom.label === 'O')!
  const targetIds = clean.atoms.slice(0, 9).map((atom) => atom.id)
  const background = clean.atoms.slice(9).map((atom) => ({ id: atom.id, label: atom.label, x: atom.x, y: atom.y }))
  await page.evaluate((id) => window.ketcher!.editor.selection({ atoms: [id] }), oxygen.id)
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  const color = page.getByTestId('color-dialog')
  await color.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await color.getByRole('button', { name: '应用颜色', exact: true }).click()
  const boldBond = clean.bonds[0].id
  await page.evaluate((id) => window.ketcher!.editor.selection({ bonds: [id] }), boldBond)
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect.poll(() => page.locator(`[data-bondid="${boldBond}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('3.2px')

  const files = Object.fromEntries(['before', 'undo', 'redo'].map((name) => [name, info.outputPath(`marked-${name}.mold`)]))
  await saveMold(page, app, files.before)
  const before = await readMold(files.before)
  expect(styleSemantics(before)[0].colors).toEqual([{ element: 'O', color: '#1A73E8' }])
  expect(styleSemantics(before)[0].widths).toHaveLength(1)
  await page.evaluate((ids) => window.ketcher!.editor.selection({ atoms: ids }), targetIds)
  const dialog = await openPerspective(page, '55', '-35')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()

  await page.keyboard.press('Control+z')
  const undone = await scene(page)
  await saveMold(page, app, files.undo, /^另存为/)
  const undo = await readMold(files.undo)
  await page.keyboard.press('Control+y')
  const redone = await scene(page)
  await saveMold(page, app, files.redo, /^另存为/)
  const redo = await readMold(files.redo)
  const expectedTargetLabels = clean.atoms.slice(0, 9).map((atom) => atom.label).sort()
  for (const [name, disk, state] of [['undo', undo, undone], ['redo', redo, redone]] as const) {
    expect.soft(styleSemantics(disk), `${name} 的真实元素与键端点`).toEqual(styleSemantics(before))
    const selection = selectedSemantics(state)
    expect.soft(selection.labels, `${name} 的目标分子`).toEqual(expectedTargetLabels)
    expect.soft(selection.boundary, `${name} 不得选入背景`).toEqual([])
    expect.soft(state.atoms.slice(9).map((atom) => ({ id: atom.id, label: atom.label, x: atom.x, y: atom.y })), `${name} 的背景坐标`).toEqual(background)
  }

  await writeFile(info.outputPath('history-identity.json'), JSON.stringify({
    before: styleSemantics(before),
    undo: styleSemantics(undo),
    redo: styleSemantics(redo),
    undone: selectedSemantics(undone),
    redone: selectedSemantics(redone),
  }, null, 2))
})

test('历史重做稿重开后氧着色和完整目标选区保持', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('F.CCOc1ccccc1.CN'))
  await deleteFirstFluorine(page)
  const clean = await scene(page)
  const oxygen = clean.atoms.find((atom) => atom.label === 'O')!
  const targetIds = clean.atoms.slice(0, 9).map((atom) => atom.id)
  await page.evaluate((id) => window.ketcher!.editor.selection({ atoms: [id] }), oxygen.id)
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  const color = page.getByTestId('color-dialog')
  await color.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await color.getByRole('button', { name: '应用颜色', exact: true }).click()
  await page.evaluate((ids) => window.ketcher!.editor.selection({ atoms: ids }), targetIds)
  const dialog = await openPerspective(page, '55', '-35')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  const file = info.outputPath('marked-redo-reopen.mold')
  await saveMold(page, app, file)
  if (app) await page.keyboard.press('Control+w')
  else {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: /^关闭标签页/ }).click()
    // Web 下载不算已保存，关闭时会询问，放弃修改后从下载的文件重开（F-090）。
    await page.getByTestId('unsaved-discard').click()
  }
  await expect(page).not.toHaveTitle(/marked-redo-reopen\.mold/)
  await openFile(page, app, file)
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="2"]')).toHaveCSS('fill', 'rgb(26, 115, 232)')
  expect(styleSemantics(await readMold(file))).toEqual([{ colors: [{ element: 'O', color: '#1A73E8' }], widths: [] }])
})


async function prepareMarkedSelection(page: Page, rectangle: boolean) {
  await page.evaluate(() => window.ketcher!.setMolecule('F.CCOc1ccccc1.CN'))
  await deleteFirstFluorine(page)
  const clean = await scene(page)
  const oxygen = clean.atoms.find((atom) => atom.label === 'O')!
  const targetIds = clean.atoms.slice(0, 9).map((atom) => atom.id)
  await page.evaluate((id) => window.ketcher!.editor.selection({ atoms: [id] }), oxygen.id)
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  const color = page.getByTestId('color-dialog')
  await color.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await color.getByRole('button', { name: '应用颜色', exact: true }).click()
  const boldBond = clean.bonds[0].id
  await page.evaluate((id) => window.ketcher!.editor.selection({ bonds: [id] }), boldBond)
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await expect.poll(() => page.locator(`[data-bondid="${boldBond}"]`).evaluate((node) => getComputedStyle(node).strokeWidth)).toBe('3.2px')
  if (rectangle) {
    const points = await Promise.all(targetIds.map((id) => atomPoint(page, id)))
    const xs = points.map((point) => point.x)
    const ys = points.map((point) => point.y)
    await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
    await page.mouse.move(Math.min(...xs) - 5, Math.min(...ys) - 5)
    await page.mouse.down()
    await page.mouse.move(Math.max(...xs) + 5, Math.max(...ys) + 5, { steps: 10 })
    await page.mouse.up()
    await expect.poll(async () => (await scene(page)).selection?.atoms?.length).toBe(9)
    await expect.poll(async () => (await scene(page)).selection?.bonds?.length).toBe(9)
  } else {
    await page.evaluate((ids) => window.ketcher!.editor.selection({ atoms: ids }), targetIds)
    await expect.poll(async () => (await scene(page)).selection?.atoms?.length).toBe(9)
    expect((await scene(page)).selection?.bonds ?? []).toEqual([])
  }
  return { clean, targetIds, background: clean.atoms.slice(9).map((atom) => ({ id: atom.id, label: atom.label, x: atom.x, y: atom.y })) }
}

function sortedIds(ids: number[] | undefined) {
  return [...(ids ?? [])].sort((a, b) => a - b)
}

test('预览另存与取消保留已确认氧颜色、键宽和投影前坐标', async ({}, info) => {
  const { page, app } = await launchApp()
  await prepareMarkedSelection(page, true)
  const baseFile = info.outputPath('preview-base.mold')
  const duringFile = info.outputPath('preview-during.mold')
  const cancelFile = info.outputPath('preview-cancel.mold')
  await saveMold(page, app, baseFile)
  const base = await readMold(baseFile)
  const dialog = await openPerspective(page, '55', '-35')
  await saveMold(page, app, duringFile, /^另存为/)
  const during = await readMold(duringFile)
  expect(styleSemantics(during)).toEqual(styleSemantics(base))
  expect(moleculeSemantics(during.molecules)).toEqual(moleculeSemantics(base.molecules))
  await dialog.getByRole('button', { name: '关闭' }).click()
  await saveMold(page, app, cancelFile, /^另存为/)
  const cancel = await readMold(cancelFile)
  expect(styleSemantics(cancel)).toEqual(styleSemantics(base))
  expect(moleculeSemantics(cancel.molecules)).toEqual(moleculeSemantics(base.molecules))

  if (app) await page.keyboard.press('Control+w')
  else {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: /^关闭标签页/ }).click()
    // Web 下载不算已保存，关闭时会询问，放弃修改后从下载的文件重开（F-090）。
    await page.getByTestId('unsaved-discard').click()
  }
  await expect(page).not.toHaveTitle(/preview-cancel\.mold/)
  await openFile(page, app, cancelFile)
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="2"]')).toHaveCSS('fill', 'rgb(26, 115, 232)')
  await writeFile(info.outputPath('preview-presentation.json'), JSON.stringify({
    base: styleSemantics(base), during: styleSemantics(during), cancel: styleSemantics(cancel),
  }, null, 2))
})

test('完整框选的九个原子与九条键在透视撤销重做后逐项恢复', async ({}, info) => {
  const { page, app } = await launchApp()
  const { targetIds, background } = await prepareMarkedSelection(page, true)
  const before = await scene(page)
  const baseFile = info.outputPath('rectangle-base.mold')
  await saveMold(page, app, baseFile)
  const dialog = await openPerspective(page, '55', '-35')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.keyboard.press('Control+z')
  const undone = await scene(page)
  await saveMold(page, app, info.outputPath('rectangle-undo.mold'), /^另存为/)
  await page.keyboard.press('Control+y')
  const redone = await scene(page)
  await saveMold(page, app, info.outputPath('rectangle-redo.mold'), /^另存为/)
  for (const [name, state] of [['undo', undone], ['redo', redone]] as const) {
    expect.soft(sortedIds(state.selection?.atoms), `${name} 原子`).toEqual(sortedIds(before.selection?.atoms))
    expect.soft(sortedIds(state.selection?.bonds), `${name} 键`).toEqual(sortedIds(before.selection?.bonds))
    expect.soft(state.atoms.slice(9).map((atom) => ({ id: atom.id, label: atom.label, x: atom.x, y: atom.y })), `${name} 背景`).toEqual(background)
  }
  expect(sortedIds(before.selection?.atoms)).toEqual(sortedIds(targetIds))
  expect(styleSemantics(await readMold(info.outputPath('rectangle-undo.mold')))).toEqual(styleSemantics(await readMold(baseFile)))
  expect(styleSemantics(await readMold(info.outputPath('rectangle-redo.mold')))).toEqual(styleSemantics(await readMold(baseFile)))
})

test('仅选原子时透视撤销重做恢复九原子且不新增键选区', async ({}, info) => {
  const { page, app } = await launchApp()
  const { targetIds, background } = await prepareMarkedSelection(page, false)
  const before = await scene(page)
  const baseFile = info.outputPath('atoms-base.mold')
  await saveMold(page, app, baseFile)
  const dialog = await openPerspective(page, '55', '-35')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.keyboard.press('Control+z')
  const undone = await scene(page)
  await saveMold(page, app, info.outputPath('atoms-undo.mold'), /^另存为/)
  await page.keyboard.press('Control+y')
  const redone = await scene(page)
  await saveMold(page, app, info.outputPath('atoms-redo.mold'), /^另存为/)
  for (const [name, state] of [['undo', undone], ['redo', redone]] as const) {
    expect.soft(sortedIds(state.selection?.atoms), `${name} 原子`).toEqual(sortedIds(targetIds))
    expect.soft(state.selection?.bonds ?? [], `${name} 键选区`).toEqual([])
    expect.soft(state.atoms.slice(9).map((atom) => ({ id: atom.id, label: atom.label, x: atom.x, y: atom.y })), `${name} 背景`).toEqual(background)
  }
  expect(styleSemantics(await readMold(info.outputPath('atoms-undo.mold')))).toEqual(styleSemantics(await readMold(baseFile)))
  expect(styleSemantics(await readMold(info.outputPath('atoms-redo.mold')))).toEqual(styleSemantics(await readMold(baseFile)))
})
