import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, launchApp } from './helpers'
import { openFile, saveMold, exportSvg } from './helpers/documentStyle'
import { sampleMold } from '../fixtures/pluginMold'

test.afterEach(closeApps)

const plateState = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<SVGGElement>('[data-plate-id]')
  return {
    id: node?.getAttribute('data-plate-id') ?? null,
    x: Number(node?.getAttribute('data-plate-x')),
    y: Number(node?.getAttribute('data-plate-y')),
    width: Number(node?.getAttribute('data-plate-width')),
    height: Number(node?.getAttribute('data-plate-height')),
    box: node?.querySelector('rect')?.getBoundingClientRect().toJSON() ?? null,
  }
})

const drawBracket = async (page: Page) => {
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await expect(page.locator('.mold-bracket-layer.drawing')).toHaveCount(1)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + 280, box.y + 180)
  await page.mouse.down()
  await page.mouse.move(box.x + 350, box.y + 280, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]').first()).toBeVisible()
}

const dragPlateToCanvas = async (page: Page, x: number, y: number) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const tile = page.getByTestId('experimental-tlc-plate')
  const tileBox = (await tile.boundingBox())!
  await page.mouse.move(tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y)
  await page.mouse.up()
  await page.waitForTimeout(350)
  await expect(page.getByTestId('experimental-template-panel')).toHaveCount(0)
}

const movePlate = async (page: Page, dx: number, dy: number) => {
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const box = (await page.locator('[data-plate-id] rect').first().boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}

const readMold = async (file: string) => {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  return {
    graphics: files['graphics.json'] ? JSON.parse(strFromU8(files['graphics.json'])) as { brackets: unknown[]; plates: Array<{ id: string; kind: string; x: number; y: number; width: number; height: number }> } : null,
    ket: files['content.ket'] ? JSON.parse(strFromU8(files['content.ket'])) as Record<string, unknown> : null,
    files,
  }
}

test('拖入最小薄层色谱板：独立选中移动、撤销重做与保存往返', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await drawBracket(page)
  const bracketBefore = await page.locator('[data-bracket-id] .bracket-path').first().getAttribute('transform')
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dragPlateToCanvas(page, canvas.x + 650, canvas.y + 420)
  await expect(page.locator('[data-plate-id]')).toHaveCount(1)
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  const initial = await plateState(page)
  expect(initial.id).toBeTruthy()

  await movePlate(page, 60, 30)
  const moved = await plateState(page)
  expect(moved.box!.x).toBeGreaterThan(initial.box!.x + 45)
  expect(moved.box!.y).toBeGreaterThan(initial.box!.y + 20)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  expect(await page.locator('[data-bracket-id] .bracket-path').first().getAttribute('transform')).toBe(bracketBefore)

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  const undone = await plateState(page)
  expect(Math.abs(undone.box!.x - initial.box!.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(undone.box!.y - initial.box!.y)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  const redone = await plateState(page)
  expect(Math.abs(redone.box!.x - moved.box!.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(redone.box!.y - moved.box!.y)).toBeLessThanOrEqual(1)

  const saved = info.outputPath('plate-a.mold')
  await saveMold(page, app, saved)
  const first = await readMold(saved)
  expect(first.graphics?.plates).toHaveLength(1)
  expect(first.graphics?.plates[0]?.kind).toBe('tlc')
  // New lanes use half the original default width. Old files keep their recorded width.
  expect(first.graphics?.plates[0]?.width).toBeCloseTo(1.3)
  expect(initial.width).toBeCloseTo(1.3)
  expect(first.graphics?.plates[0]?.width).toBeCloseTo(initial.width)
  expect(first.graphics?.plates[0]?.height).toBeCloseTo(3.4)
  expect(first.graphics?.brackets).toHaveLength(1)
  expect(strFromU8(first.files['previews/preview.svg'])).toContain('tlc-plate')
  const exportedSvg = info.outputPath('plate-a.svg')
  await exportSvg(page, app, exportedSvg)
  const boardSvg = await readFile(exportedSvg, 'utf8')
  expect(boardSvg).toContain('tlc-plate')
  expect(boardSvg).not.toContain('data-bondid=')
  expect(boardSvg).not.toContain('bracket-path')
  const molecules = Object.values(first.ket ?? {}).filter((value) => value && Array.isArray((value as { atoms?: unknown[] }).atoms)) as Array<{ atoms: unknown[]; bonds: unknown[] }>
  expect(molecules[0].atoms).toHaveLength(6)
  expect(molecules[0].bonds).toHaveLength(6)

  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  expect(await page.locator('[data-plate-id]').count()).toBe(1)
  expect(await page.locator('[data-bracket-id]').count()).toBe(1)
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(2)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, saved)
  await page.waitForTimeout(400)
  expect(await page.locator('[data-plate-id]').count()).toBe(1)
  const beforeMove = await plateState(page)
  await movePlate(page, 40, -25)
  const afterMove = await plateState(page)
  expect(afterMove.x).not.toBeCloseTo(beforeMove.x, 2)
  const movedFile = info.outputPath('plate-a-moved.mold')
  await saveMold(page, app, movedFile, /^另存为/)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, movedFile)
  await page.waitForTimeout(400)
  const reloaded = await plateState(page)
  expect(reloaded.x).toBeCloseTo(afterMove.x, 2)
  expect(reloaded.y).toBeCloseTo(afterMove.y, 2)
})

test('只有一块板的空白稿保存重开仍可选中移动', async ({}, info) => {
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dragPlateToCanvas(page, canvas.x + 620, canvas.y + 420)
  await expect(page.locator('[data-plate-id]')).toHaveCount(1)
  const before = await plateState(page)
  const saved = info.outputPath('plate-only.mold')
  await saveMold(page, app, saved)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, saved)
  await page.waitForTimeout(400)
  await expect(page.locator('[data-plate-id]')).toHaveCount(1)
  await movePlate(page, 35, 20)
  const moved = await plateState(page)
  expect(moved.x).toBeGreaterThan(before.x)
  const movedFile = info.outputPath('plate-only-moved.mold')
  await saveMold(page, app, movedFile, /^另存为/)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, movedFile)
  await page.waitForTimeout(400)
  const reopened = await plateState(page)
  expect(reopened.x).toBeCloseTo(moved.x, 2)
  expect(reopened.y).toBeCloseTo(moved.y, 2)
})

test('放大画布下移动板使用模型坐标，旧稿和插件稿仍可另存重开', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dragPlateToCanvas(page, canvas.x + 620, canvas.y + 420)
  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  await page.waitForTimeout(300)
  const before = await plateState(page)
  const view = await page.evaluate(() => ({ zoom: window.ketcher!.editor.zoom(), scale: window.ketcher!.editor.render.options.microModeScale }))
  await movePlate(page, 30, 20)
  const after = await plateState(page)
  expect(after.x - before.x).toBeCloseTo(30 / (view.scale * view.zoom), 1)
  expect(after.y - before.y).toBeCloseTo(20 / (view.scale * view.zoom), 1)

  const legacy = path.resolve('tests/fixtures/legacy-ket.mold')
  await openFile(page, app, legacy)
  await page.waitForTimeout(400)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  const legacySaved = info.outputPath('legacy-no-plates.mold')
  await saveMold(page, app, legacySaved, /^另存为/)
  const legacyRead = await readMold(legacySaved)
  expect(legacyRead.graphics?.plates ?? []).toHaveLength(0)

  const pluginBytes = sampleMold()
  const pluginSource = info.outputPath('plugin-source.mold')
  await writeFile(pluginSource, pluginBytes)
  await openFile(page, app, pluginSource)
  await page.waitForTimeout(400)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  const pluginSaved = info.outputPath('plugin-with-plates-unchanged.mold')
  await saveMold(page, app, pluginSaved, /^另存为/)
  const pluginRead = await readMold(pluginSaved)
  expect(Object.keys(pluginRead.files).filter((name) => name.startsWith('plugins/')).length).toBeGreaterThan(0)
})

const beginPlateDrag = async (page: Page, x: number, y: number) => {
  if (!(await page.getByTestId('experimental-template-panel').count())) {
    await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  }
  if (!(await page.getByTestId('experimental-category-view').count())) {
    await page.getByTestId('experimental-category-tlc').click()
  }
  const tile = page.getByTestId('experimental-tlc-plate')
  const tileBox = (await tile.boundingBox())!
  await page.mouse.move(tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
}

test('拖动中 Esc 取消，下一次拖入仍只记一块板', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await beginPlateDrag(page, canvas.x + 620, canvas.y + 400)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(350)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await beginPlateDrag(page, canvas.x + 620, canvas.y + 400)
  await page.mouse.up()
  await page.waitForTimeout(350)
  expect(await page.locator('[data-plate-id]').count()).toBe(1)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
})

test('桌面拖动未松手时切稿取消，切回旧稿再松手也不提交', async ({}, info) => {
  test.skip(info.project.name !== 'electron-core', 'Ctrl+Tab 桌面路径')
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const savedA = info.outputPath('switch-A.mold')
  await saveMold(page, app, savedA)
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const savedB = info.outputPath('switch-B.mold')
  await saveMold(page, app, savedB)
  const tabs = page.getByRole('tab')
  await tabs.first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await beginPlateDrag(page, canvas.x + 620, canvas.y + 380)
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await page.mouse.up()
  await page.waitForTimeout(400)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  expect((await page.title()).startsWith('*')).toBe(false)

  await tabs.first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  await beginPlateDrag(page, canvas.x + 620, canvas.y + 380)
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(400)
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await page.mouse.up()
  await page.waitForTimeout(400)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  expect((await page.title()).startsWith('*')).toBe(false)

  const a = await readMold(savedA)
  const b = await readMold(savedB)
  expect(a.graphics?.plates ?? []).toHaveLength(0)
  expect(b.graphics?.plates ?? []).toHaveLength(0)
  const bMolecules = Object.values(b.ket ?? {}).filter((value) => value && Array.isArray((value as { atoms?: unknown[] }).atoms)) as Array<{ atoms: unknown[]; bonds: unknown[] }>
  expect(bMolecules).toHaveLength(1)
  expect(bMolecules[0].atoms).toHaveLength(3)
  expect(bMolecules[0].bonds).toHaveLength(2)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
})


test('透视预览另存保留独立板，分子选区的 SVG 只含所选分子', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO.CN'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dragPlateToCanvas(page, canvas.x + 620, canvas.y + 380)
  const original = await plateState(page)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2], bonds: [0, 1] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('45')
  await dialog.getByLabel('Y轴角度').fill('-25')
  const file = info.outputPath('confirmed-with-plate.mold')
  await saveMold(page, app, file, /^另存为/)
  const saved = await readMold(file)
  expect(saved.graphics?.plates).toHaveLength(1)
  expect(saved.graphics?.plates[0]).toMatchObject({
    id: original.id, kind: 'tlc', x: original.x, y: original.y, width: original.width, height: original.height,
  })
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.keyboard.press('Control+z')
  await expect(page.locator('[data-plate-id]')).toHaveAttribute('data-plate-id', original.id!)
  await page.keyboard.press('Control+y')
  await expect(page.locator('[data-plate-id]')).toHaveAttribute('data-plate-id', original.id!)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2], bonds: [0, 1] }))
  const svg = await exportSvg(page, app, info.outputPath('selection.svg'))
  expect(svg).not.toContain('tlc-plate')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const whole = await exportSvg(page, app, info.outputPath('whole.svg'))
  expect(whole).toContain('tlc-plate')
})

test('恢复未保存的图稿可继续移动原板', async ({}, info) => {
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dragPlateToCanvas(page, canvas.x + 565, canvas.y + 350)
  const original = await plateState(page)
  await expect.poll(() => page.evaluate(async () => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const read = db.transaction('tab-drafts').objectStore('tab-drafts').getAll()
      read.onsuccess = () => { db.close(); resolve(read.result.flatMap(record => (record.plates ?? []).map((plate: { id: string }) => plate.id))) }
      read.onerror = () => { db.close(); reject(read.error) }
    }
  })), { timeout: 25_000 }).toContain(original.id)
  await page.reload()
  await page.getByTestId('recovery-restore-all').click()
  await expect(page.locator('[data-plate-id]')).toHaveAttribute('data-plate-id', original.id!)
  await movePlate(page, 45, 20)
  const moved = await plateState(page)
  expect(moved.x).toBeGreaterThan(original.x)
  const file = info.outputPath('recovered-plate.mold')
  await saveMold(page, app, file, /^另存为/)
  expect((await readMold(file)).graphics?.plates[0]).toMatchObject({ id: original.id, x: moved.x, y: moved.y })
})

test('TLC 单击和反向框选可删除整板，改名及单个斑点互不干扰', async ({}, info) => {
  test.setTimeout(150_000)
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const rect = page.locator('.left-tool-panel').getByTestId('mold-select-rectangle')
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  const plates = page.locator('[data-plate-id]')
  const selected = page.locator('[data-plate-selected="true"]')
  const drag = async (x: number, y: number, endX: number, endY: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(endX, endY, { steps: 8 })
    await page.mouse.up()
  }
  for (const x of [300, 490, 780]) await dragPlateToCanvas(page, canvas.x + x, canvas.y + 190)
  await rect.click()
  await expect(plates).toHaveCount(3)
  const first = plates.first()
  await first.locator('.tlc-lane-name').first().click()
  const name = page.locator('.tlc-name-input')
  await name.fill('X乙醇')
  await name.press('Home')
  await name.press('Delete')
  await expect(name).toHaveValue('乙醇')
  await name.press('Enter')
  await expect(plates).toHaveCount(3)
  const snapshot = () => plates.evaluateAll(nodes => nodes.map(n => ({
    id: n.getAttribute('data-plate-id'),
    names: [...n.querySelectorAll('.tlc-lane-name title')].map(t => t.textContent),
    spots: [...n.querySelectorAll('[data-spot-id]')].map(p => [p.getAttribute('data-spot-id'), p.getAttribute('data-rf')]),
  })))
  const original = await snapshot()
  const spots = first.locator('[data-spot-id]')
  await spots.first().locator('.tlc-spot-hit').click()
  await page.keyboard.press('Delete')
  await expect(spots).toHaveCount(original[0].spots.length - 1)
  await expect(plates).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await expect.poll(snapshot).toEqual(original)
  await page.mouse.click(canvas.x + 62, canvas.y + 70)
  await first.locator('.tlc-plate').click()
  await expect(selected).toHaveCount(1)
  await page.keyboard.press('Delete')
  await expect.poll(snapshot).toEqual(original.slice(1))
  await page.keyboard.press('Control+z')
  await expect.poll(snapshot).toEqual(original)
  await page.evaluate(() => window.ketcher!.editor.zoom(1.25))
  await page.waitForTimeout(250)
  const [a, b] = await Promise.all([0, 1].map(i => plates.nth(i).locator('.tlc-plate').boundingBox()))
  const sweep = () => drag(b!.x + 5, b!.y - 35, a!.x + a!.width - 5, a!.y + a!.height + 38)
  await sweep()
  await expect(selected).toHaveCount(2)
  await page.mouse.click(canvas.x + 70, canvas.y + 70)
  await expect(selected).toHaveCount(0)
  await sweep()
  await expect(selected).toHaveCount(2)
  await page.screenshot({ path: info.outputPath('tlc-selected.png') })
  const svg = await exportSvg(page, app, info.outputPath('tlc-selected.svg'))
  expect(await page.evaluate(text => new DOMParser().parseFromString(text, 'image/svg+xml').querySelectorAll('.tlc-plate').length, svg)).toBe(2)
  await page.keyboard.press('Delete')
  await expect.poll(snapshot).toEqual(original.slice(2))
  await page.keyboard.press('Control+z')
  await expect.poll(snapshot).toEqual(original)
  await page.keyboard.press('Control+y')
  await expect.poll(snapshot).toEqual(original.slice(2))
  const file = info.outputPath('deleted.mold')
  await saveMold(page, app, file)
  await page.locator('.document-tab.active .document-tab-close').click()
  await openFile(page, app, file)
  await expect.poll(snapshot).toEqual(original.slice(2))
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
})

test('同框色谱板及器材整组导出、删除，撤销一次恢复，切稿清空选区', async ({}, info) => {
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  const x = canvas.x + 380
  const y = canvas.y + 180
  await dragPlateToCanvas(page, x, y)
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-equipment').click()
  await page.getByTestId('experimental-equipment-beaker').click()
  await page.mouse.click(x + 185, y)
  const plate = page.locator('[data-plate-id]')
  const beaker = page.locator('[data-equipment-kind="beaker"]')
  await expect(beaker).toHaveCount(1)
  const sweep = async () => {
    await page.mouse.move(x - 100, y - 100)
    await page.mouse.down()
    await page.mouse.move(x + 260, y + 100, { steps: 9 })
    await page.mouse.up()
    await expect(plate.locator('.tlc-plate')).toHaveAttribute('data-plate-selected', 'true')
    await expect(beaker).toHaveAttribute('data-equipment-selected', 'true')
  }
  await sweep()
  const svg = await exportSvg(page, app, info.outputPath('plate-beaker.svg'))
  expect(svg).toContain('tlc-plate')
  expect(svg).toContain('beaker')
  await page.keyboard.press('Delete')
  await expect(plate).toHaveCount(0)
  await expect(beaker).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(plate).toHaveCount(1)
  await expect(beaker).toHaveCount(1)
  await sweep()
  const first = page.getByRole('tab').first()
  await page.getByTestId('new-document-tab').click()
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(plate).toHaveCount(0)
  await first.locator('.document-tab-name').click()
  await expect(plate).toHaveCount(1)
  await page.keyboard.press('Delete')
  await expect(plate).toHaveCount(1)
  await expect(beaker).toHaveCount(1)
})
