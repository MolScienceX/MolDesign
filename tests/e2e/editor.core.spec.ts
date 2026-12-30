import { nmrContent } from './helpers'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, isBrowser, launchApp, mockSaveDialog, openNmr, saveThroughToolbar, waitForTabEditor, closeTab, expectTitleAfterSave, expectStateAfterSave, continueFromSavedCopy } from './helpers'

test.afterEach(closeApps)

const persistentToolButtons = (page: Page) => page.locator(
  '.left-tool-panel button.tool-active, .right-element-panel .element-grid button.tool-active, .bottom-view-bar button.tool-active:not([data-testid="mold-grid-toggle"])',
)

async function expectToolActive(page: Page, testId: string | null, evidenceName: string): Promise<void> {
  await page.mouse.move(700, 60)
  const observed = await persistentToolButtons(page).evaluateAll((buttons) => buttons.map((button) => {
    const style = getComputedStyle(button)
    return {
      testId: button.getAttribute('data-testid'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      hover: button.matches(':hover'),
      focused: document.activeElement === button,
    }
  }))
  console.log(`${evidenceName} 落笔前工具红框：${JSON.stringify(observed)}`)
  await page.screenshot({ path: test.info().outputPath(`${evidenceName}-before.png`), fullPage: true })
  if (testId !== null) expect(observed.length).toBeGreaterThan(0)
  expect(observed.map((button) => button.testId)).toEqual(testId === null ? [] : Array(observed.length).fill(testId))
  for (const button of observed) {
    expect(button).toMatchObject({ outlineStyle: 'solid', outlineWidth: '2px', hover: false, focused: false })
    expect(button.outlineColor).not.toBe('rgba(0, 0, 0, 0)')
  }
}

async function drawIndependentBond(page: Page, offsetY: number): Promise<void> {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  const x = bounds.x + 320
  const y = bounds.y + offsetY
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 80, y, { steps: 6 })
  await page.mouse.up()
}

const bondTypes = (page: Page) => page.evaluate(() =>
  [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type),
)

const atomLabels = (page: Page) => page.evaluate(() =>
  [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.label),
)

test('绘制单键、撤销重做、缩放与选择', async () => {
  const { page } = await launchApp()
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  const x = bounds!.x + bounds!.width * 0.5
  const y = bounds!.y + bounds!.height * 0.5
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 80, y, { steps: 6 })
  await page.mouse.up()
  await expectStructure(page, 2, 1)
  await page.keyboard.press('Control+z')
  await expectStructure(page, 0, 0)
  await page.keyboard.press('Control+y')
  await expectStructure(page, 2, 1)
  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-in').click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.6)
  await page.keyboard.press('Control+0')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.5)
  await page.keyboard.press('Control+a')
  expect(await page.evaluate(() => window.ketcher!.editor.selection())).not.toBeNull()
})

async function drawBenzene(page: Page): Promise<void> {
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 350, y: 250 } })
  await expectStructure(page, 6, 6)
}

test('应用内复制、剪切与粘贴', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.keyboard.press('Control+c')
  await page.mouse.move(650, 420)
  await page.keyboard.press('Control+v')
  await expectStructure(page, 6, 4, 30_000)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.keyboard.press('Control+x')
  await expectStructure(page, 0, 0, 30_000)
  await page.keyboard.press('Control+v')
  await expectStructure(page, 6, 4, 30_000)
})

test('应用内粘贴落在光标处且新片段被选中', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.keyboard.press('Control+c')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')

  const pasteAt = async (offsetX: number, offsetY: number, expectedAtoms: number) => {
    const click = { x: box.x + offsetX, y: box.y + offsetY }
    await page.mouse.move(click.x, click.y)
    await page.keyboard.press('Control+v')
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(expectedAtoms)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(3)
    const center = await page.evaluate(() => {
      const selection = window.ketcher!.editor.selection() as { atoms?: number[] } | null
      const struct = window.ketcher!.editor.struct()
      const points = (selection?.atoms ?? []).flatMap((id) => {
        const atom = struct.atoms.get(id)
        return atom ? [atom.pp] : []
      })
      return {
        count: points.length,
        x: points.reduce((sum, point) => sum + point.x, 0) / Math.max(points.length, 1),
        y: points.reduce((sum, point) => sum + point.y, 0) / Math.max(points.length, 1),
      }
    })
    const screen = await page.evaluate(({ x, y }) => {
      const render = window.ketcher!.editor.render
      const canvasPoint = { x: x * render.options.microModeScale, y: y * render.options.microModeScale }
      const rect = render.clientArea.getBoundingClientRect()
      return {
        x: rect.left + (canvasPoint.x - render.viewBox.minX) * render.options.zoom,
        y: rect.top + (canvasPoint.y - render.viewBox.minY) * render.options.zoom,
      }
    }, center)
    return { click, center, screen }
  }

  const top = await pasteAt(860, 160, 6)
  expect(top.center.count).toBe(3)
  expect(Math.abs(top.screen.x - top.click.x)).toBeLessThan(16)
  expect(Math.abs(top.screen.y - top.click.y)).toBeLessThan(16)

  const bottom = await pasteAt(860, 620, 9)
  expect(bottom.center.count).toBe(3)
  expect(Math.abs(bottom.screen.x - bottom.click.x)).toBeLessThan(16)
  expect(Math.abs(bottom.screen.y - bottom.click.y)).toBeLessThan(16)
  // 两次落点必须分开，且下方点击的屏幕 y 更大（不会被上游取反成镜像）
  expect(bottom.click.y - top.click.y).toBeGreaterThan(300)
  expect(bottom.screen.y - top.screen.y).toBeGreaterThan(300)
})

test('网格与结构同步拖动缩放', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  await expect(page.getByTestId('mold-grid')).toHaveCount(1)

  const gridPoint = (modelX: number, modelY: number) => page.evaluate(({ x, y }) => {
    const grid = document.querySelector('g.mold-grid') as SVGGElement | null
    if (!grid) throw new Error('缺少网格组')
    const matrix = grid.getScreenCTM()
    if (!matrix) throw new Error('网格不可见')
    const point = new DOMPoint(x, y).matrixTransform(matrix)
    return { x: point.x, y: point.y }
  }, { x: modelX, y: modelY })

  const modelPoint = (modelX: number, modelY: number) => page.evaluate(({ x, y }) => {
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    const canvas = { x: x * render.options.microModeScale, y: y * render.options.microModeScale }
    return {
      x: rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom,
    }
  }, { x: modelX, y: modelY })

  const assertAligned = async () => {
    const grid = await gridPoint(0, 0)
    const model = await modelPoint(0, 0)
    expect(Math.abs(grid.x - model.x)).toBeLessThan(1.5)
    expect(Math.abs(grid.y - model.y)).toBeLessThan(1.5)
  }

  await assertAligned()

  // 抓手拖动 200px：网格必须与结构一起移动（同一坐标系）
  await page.locator('.bottom-view-bar').getByTestId('mold-hand').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await page.mouse.move(box.x + 400, box.y + 400)
  await page.mouse.down()
  await page.mouse.move(box.x + 400, box.y + 600, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  await assertAligned()

  // 缩小一级：仍然对齐
  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-out').click()
  await page.waitForTimeout(300)
  await assertAligned()
})

function ringAtoms(snapshot: Awaited<ReturnType<typeof alignmentSnapshot>>) {
  return [0, 1, 2].map((group) => snapshot.atoms.slice(group * 6, (group + 1) * 6))
}

async function alignmentSnapshot(page: Page) {
  return page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    return {
      currentTab: document.querySelector('.document-tab.active .document-tab-name')?.textContent ?? '',
      selection: window.ketcher!.editor.selection(),
      atoms: [...struct.atoms].map(([id, atom]) => ({ id, x: atom.pp.x, y: atom.pp.y })),
      bonds: [...struct.bonds].map(([id, bond]) => ({ id, type: bond.type, begin: bond.begin, end: bond.end })),
    }
  })
}

function bondConnections(snapshot: Awaited<ReturnType<typeof alignmentSnapshot>>) {
  const atomOrder = new Map(snapshot.atoms.map((atom, index) => [atom.id, index]))
  return snapshot.bonds.map((bond) => ({ type: bond.type, begin: atomOrder.get(bond.begin), end: atomOrder.get(bond.end) }))
}

function expectRingAlignment(before: Awaited<ReturnType<typeof alignmentSnapshot>>, after: Awaited<ReturnType<typeof alignmentSnapshot>>, groups: readonly number[] = [0, 1, 2]) {
  const target = Math.min(...before.atoms.map((atom) => atom.x))
  for (const groupIndex of groups) {
    const beforeGroup = ringAtoms(before)[groupIndex]
    const afterGroup = ringAtoms(after)[groupIndex]
    expect(Math.min(...afterGroup.map((atom) => atom.x))).toBeCloseTo(target, 8)
    const dx = afterGroup[0].x - beforeGroup[0].x
    for (const [atomIndex, beforeAtom] of beforeGroup.entries()) {
      const afterAtom = afterGroup[atomIndex]
      expect(afterAtom.y).toBeCloseTo(beforeAtom.y, 8)
      expect(afterAtom.x - beforeAtom.x).toBeCloseTo(dx, 8)
    }
  }
  expect(bondConnections(after)).toEqual(bondConnections(before))
}

function atomCoordinates(snapshot: Awaited<ReturnType<typeof alignmentSnapshot>>) {
  return snapshot.atoms.map(({ x, y }) => ({ x, y }))
}

async function prepareThreeRingsAndBackground(page: Page) {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  for (const [index, point] of [[260, 180], [560, 360], [860, 540]].entries()) {
    await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
    await canvas.click({ position: { x: point[0], y: point[1] } })
    await expectStructure(page, (index + 1) * 6, (index + 1) * 6)
  }
  const tabA = page.getByRole('tab').first()
  await page.getByTestId('new-document-tab').click()
  const tabB = page.getByRole('tab').nth(1)
  await waitForTabEditor(page, tabB)
  await page.getByTestId('mold-atom-O').click()
  await canvas.click({ position: { x: 400, y: 200 } })
  await expectStructure(page, 1, 0)
  const background = {
    ket: await page.evaluate(() => window.ketcher!.getKet()),
    dirty: await tabB.locator('.document-tab-name').innerText(),
  }
  const backgroundTab = page.locator(`[data-testid="${await tabB.getAttribute('data-testid')}"]`)
  await tabA.locator('.document-tab-name').click()
  await waitForTabEditor(page, tabA)
  return { canvas, bounds, tabA, tabB: backgroundTab, background }
}

for (const [entry, title] of [['rectangle', '矩形'], ['lasso', '套索'], ['menu', '菜单全选']] as const) {
  test(`首次左对齐经${title}选择三个苯环即生效`, async () => {
    const { page } = await launchApp()
    const { bounds, tabB, background } = await prepareThreeRingsAndBackground(page)
    if (entry === 'menu') {
      await page.getByRole('button', { name: '≡ 菜单' }).click()
      await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
      await page.locator('.menu-command-list').getByRole('button', { name: /^全选/ }).click()
    } else {
      await page.locator('.bottom-view-bar').getByTestId(entry === 'rectangle' ? 'mold-select-rectangle' : 'mold-select-lasso').click()
      await page.mouse.move(bounds.x + 140, bounds.y + 90)
      await page.mouse.down()
      if (entry === 'rectangle') {
        await page.mouse.move(bounds.x + 1010, bounds.y + 680, { steps: 12 })
      } else {
        await page.mouse.move(bounds.x + 1010, bounds.y + 90, { steps: 4 })
        await page.mouse.move(bounds.x + 1010, bounds.y + 680, { steps: 8 })
        await page.mouse.move(bounds.x + 140, bounds.y + 680, { steps: 4 })
        await page.mouse.move(bounds.x + 140, bounds.y + 90, { steps: 4 })
      }
      await page.mouse.up()
    }
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(18)
    const release = await alignmentSnapshot(page)
    await page.screenshot({ path: test.info().outputPath(`${entry}-release.png`), fullPage: true })

    await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
    const menu = await alignmentSnapshot(page)
    expect(menu.selection).toEqual(release.selection)
    expect(menu.currentTab).toBe(release.currentTab)
    await page.screenshot({ path: test.info().outputPath(`${entry}-menu.png`), fullPage: true })

    await page.getByRole('button', { name: '左对齐', exact: true }).click()
    const aligned = await alignmentSnapshot(page)
    await writeFile(test.info().outputPath(`${entry}-preliminary.json`), JSON.stringify({ entry, release, menu, aligned }, null, 2))
    expect(aligned.selection?.atoms).toEqual(aligned.atoms.map((atom) => atom.id))
    expect(aligned.selection?.bonds).toEqual(aligned.bonds.map((bond) => bond.id))
    expect(aligned.currentTab).toBe(release.currentTab)
    expectRingAlignment(release, aligned)
    await page.screenshot({ path: test.info().outputPath(`${entry}-aligned.png`), fullPage: true })

    await page.keyboard.press('Control+z')
    await expect.poll(async () => atomCoordinates(await alignmentSnapshot(page))).toEqual(atomCoordinates(release))
    const undone = await alignmentSnapshot(page)
    await page.keyboard.press('Control+y')
    await expect.poll(async () => atomCoordinates(await alignmentSnapshot(page))).toEqual(atomCoordinates(aligned))
    const redone = await alignmentSnapshot(page)
    await page.screenshot({ path: test.info().outputPath(`${entry}-redone.png`), fullPage: true })

    await page.keyboard.press('Control+z')
    await expect.poll(async () => atomCoordinates(await alignmentSnapshot(page))).toEqual(atomCoordinates(release))
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
    await page.mouse.move(bounds.x + 140, bounds.y + 90)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 720, bounds.y + 450, { steps: 10 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(12)
    await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
    await page.getByRole('button', { name: '左对齐', exact: true }).click()
    const partial = await alignmentSnapshot(page)
    expectRingAlignment(release, partial, [0, 1])
    expect(partial.atoms.slice(12, 18).map(({ x, y }) => ({ x, y }))).toEqual(release.atoms.slice(12, 18).map(({ x, y }) => ({ x, y })))
    await page.screenshot({ path: test.info().outputPath(`${entry}-partial.png`), fullPage: true })

    await tabB.locator('.document-tab-name').click()
    await waitForTabEditor(page, tabB)
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(background.ket)
    await expect(tabB.locator('.document-tab-name')).toHaveText(background.dirty)
    const backgroundAfter = { ket: background.ket, dirty: background.dirty }
    const evidence = { entry, release, menu, aligned, undone, redone, partial, backgroundBefore: background, backgroundAfter }
    await writeFile(test.info().outputPath(`${entry}-measurements.json`), JSON.stringify(evidence, null, 2))
    console.log(`${entry} 首次排布测量：${JSON.stringify({
      releaseMinX: ringAtoms(release).map((group) => Math.min(...group.map((atom) => atom.x))),
      alignedMinX: ringAtoms(aligned).map((group) => Math.min(...group.map((atom) => atom.x))),
      output: test.info().outputPath(`${entry}-measurements.json`),
    })}`)
  })
}

async function dragCanvasRectangle(page: Page, bounds: { x: number; y: number }, from: [number, number], to: [number, number]) {
  await page.mouse.move(bounds.x + from[0], bounds.y + from[1])
  await page.mouse.down()
  await page.mouse.move(bounds.x + to[0], bounds.y + to[1], { steps: 10 })
  await page.mouse.up()
}

async function applyHexColor(page: Page, hex: string, highlight = false) {
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill(hex)
  if (highlight) await page.getByRole('button', { name: '区域高亮', exact: true }).click()
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
}

async function presentationSnapshot(page: Page) {
  return page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const atoms = [...struct.atoms].map(([id, atom]) => {
      const element = document.querySelector(`.editor-tab-content.active [data-atom-id="${id}"]`)
      return { id, label: atom.label, x: atom.pp.x, y: atom.pp.y, color: element ? getComputedStyle(element).fill : null }
    })
    const bonds = [...struct.bonds].map(([id, bond]) => {
      const element = document.querySelector(`.editor-tab-content.active [data-bondid="${id}"]`)
      const style = element ? getComputedStyle(element) : null
      return { id, begin: bond.begin, end: bond.end, type: bond.type, color: style?.stroke ?? null, width: style?.strokeWidth ?? null }
    })
    const glows = [...document.querySelectorAll('.editor-tab-content.active .mold-visual-glow')]
    const firstRingHighlighted = atoms.slice(0, 6).every((atom) => {
      const element = document.querySelector(`.editor-tab-content.active [data-atom-id="${atom.id}"]`)
      if (!element) return false
      const center = element.getBoundingClientRect()
      const x = center.left + center.width / 2
      const y = center.top + center.height / 2
      return glows.some((glow) => {
        const box = glow.getBoundingClientRect()
        return Math.abs(box.left + box.width / 2 - x) < 24 && Math.abs(box.top + box.height / 2 - y) < 24
      })
    })
    return {
      currentTab: document.querySelector('.document-tab.active .document-tab-name')?.textContent ?? '',
      selection: window.ketcher!.editor.selection(), atoms, bonds,
      glowCount: glows.length, firstRingHighlighted,
    }
  })
}

async function settledRingPresentation(page: Page) {
  await expect.poll(async () => {
    const snapshot = await presentationSnapshot(page)
    return snapshot.atoms[0]?.color === 'rgb(189, 23, 172)' && snapshot.firstRingHighlighted
  }).toBe(true)
  return presentationSnapshot(page)
}

function expectRingPresentation(snapshot: Awaited<ReturnType<typeof presentationSnapshot>>) {
  const purple = 'rgb(189, 23, 172)'
  const blue = 'rgb(26, 115, 232)'
  for (const atom of snapshot.atoms.slice(0, 6)) expect(atom.color).toBe(purple)
  for (const bond of snapshot.bonds.slice(0, 6)) {
    expect(bond.color).toBe(purple)
    expect(bond.width).toBe('3.2px')
  }
  for (const atom of snapshot.atoms.slice(6, 12)) {
    expect(atom.color).not.toBe(purple)
    expect(atom.color).not.toBe(blue)
  }
  for (const bond of snapshot.bonds.slice(6, 12)) {
    expect(bond.color).not.toBe(purple)
    expect(bond.color).not.toBe(blue)
    expect(bond.width).not.toBe('3.2px')
  }
  for (const atom of snapshot.atoms.slice(12, 18)) expect(atom.color).toBe(blue)
  for (const bond of snapshot.bonds.slice(12, 18)) {
    expect(bond.color).toBe(blue)
    expect(bond.width).not.toBe('3.2px')
  }
  expect(snapshot.glowCount).toBeGreaterThanOrEqual(6)
  expect(snapshot.firstRingHighlighted).toBe(true)
}

async function settledNitrogenPresentation(page: Page) {
  await expect.poll(async () => {
    const snapshot = await presentationSnapshot(page)
    return snapshot.atoms.find((atom) => atom.label === 'N')?.color === 'rgb(189, 23, 172)'
  }).toBe(true)
  return presentationSnapshot(page)
}

function nitrogenCoordinates(snapshot: Awaited<ReturnType<typeof presentationSnapshot>>) {
  return snapshot.atoms.map(({ label, x, y }) => ({ label, x, y }))
}

function nitrogenRelativeCoordinates(snapshot: Awaited<ReturnType<typeof presentationSnapshot>>) {
  const nitrogen = snapshot.atoms.find((atom) => atom.label === 'N')!
  const chlorine = snapshot.atoms.find((atom) => atom.label === 'Cl')!
  return { dx: chlorine.x - nitrogen.x, dy: chlorine.y - nitrogen.y }
}

test('排布后三个环的颜色、键宽和高亮按实际结构保留', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  const { bounds, tabB, background } = await prepareThreeRingsAndBackground(page)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await dragCanvasRectangle(page, bounds, [150, 90], [390, 280])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(6)
  await applyHexColor(page, '#BD17AC')
  await applyHexColor(page, '#BD17AC', true)
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()

  await dragCanvasRectangle(page, bounds, [700, 430], [1010, 680])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(6)
  await applyHexColor(page, '#1A73E8')

  await dragCanvasRectangle(page, bounds, [140, 90], [1010, 680])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(18)
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  const aligned = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-aligned.json'), JSON.stringify(aligned, null, 2))
  await page.screenshot({ path: test.info().outputPath('rings-aligned.png'), fullPage: true })
  expectRingPresentation(aligned)

  const crossUndo = []
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press('Control+z')
    crossUndo.push(await presentationSnapshot(page))
  }
  const crossRedo = []
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press('Control+y')
    crossRedo.push(await presentationSnapshot(page))
  }
  const crossedHistory = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-cross-history.json'), JSON.stringify({ crossUndo, crossRedo, crossedHistory }, null, 2))
  expectRingPresentation(crossedHistory)
  expect(crossedHistory.atoms.map(({ x, y }) => ({ x, y }))).toEqual(aligned.atoms.map(({ x, y }) => ({ x, y })))

  await page.keyboard.press('Control+z')
  const undone = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-undo.json'), JSON.stringify(undone, null, 2))
  expectRingPresentation(undone)
  expect(undone.selection?.atoms).toHaveLength(18)
  await page.keyboard.press('Control+y')
  const redone = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-redo.json'), JSON.stringify(redone, null, 2))
  expectRingPresentation(redone)
  expect(redone.selection?.atoms).toHaveLength(18)

  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '横向分布', exact: true }).click()
  const distributed = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-distribute.json'), JSON.stringify(distributed, null, 2))
  expectRingPresentation(distributed)
  expect(distributed.selection?.atoms).toHaveLength(18)
  await expect(page.getByText(/请至少框选 3 个独立对象/)).toHaveCount(0)

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await dragCanvasRectangle(page, bounds, [140, 90], [720, 450])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(12)
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  const twoRings = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-two.json'), JSON.stringify(twoRings, null, 2))
  expectRingPresentation(twoRings)

  const target = test.info().outputPath('colored.mold')
  if (app) await mockSaveDialog(app, target, 'mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('colored.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(target)
  }
  await expectTitleAfterSave(page, 'colored.mold')
  await expectStateAfterSave(page)
  const styling = JSON.parse(strFromU8(unzipSync(await readFile(target))['styling.json']))
  await writeFile(test.info().outputPath('rings-styling.json'), JSON.stringify(styling, null, 2))

  await closeTab(page)
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, target)
  }
  const choosing = app ? undefined : page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
  if (choosing) await (await choosing).setFiles(target)
  const coloredTab = page.locator('.document-tab').filter({ hasText: 'colored.mold' })
  await expect(coloredTab).toHaveAttribute('aria-selected', 'true')
  await waitForTabEditor(page, coloredTab)
  const reopened = await settledRingPresentation(page)
  await writeFile(test.info().outputPath('rings-reopened.json'), JSON.stringify(reopened, null, 2))
  await page.screenshot({ path: test.info().outputPath('rings-reopened.png'), fullPage: true })
  expectRingPresentation(reopened)

  await tabB.locator('.document-tab-name').click()
  await waitForTabEditor(page, tabB)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(background.ket)
  await expect(tabB.locator('.document-tab-name')).toHaveText(background.dirty)
})

test('删除 O 后排布只让 N 保留目标颜色', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = (await canvas.boundingBox())!
  for (const [index, symbol] of ['O', 'N', 'Cl'].entries()) {
    await page.getByTestId(`mold-atom-${symbol}`).click()
    await canvas.click({ position: { x: 300 + index * 260, y: 220 + index * 140 } })
  }
  await expectStructure(page, 3, 0)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await dragCanvasRectangle(page, bounds, [220, 140], [380, 300])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(1)
  await page.keyboard.press('Delete')
  await expectStructure(page, 2, 0)

  await dragCanvasRectangle(page, bounds, [480, 280], [640, 440])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(1)
  await applyHexColor(page, '#BD17AC')
  await dragCanvasRectangle(page, bounds, [480, 280], [900, 580])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(2)
  const beforeAlign = await presentationSnapshot(page)
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  const observed = await settledNitrogenPresentation(page)
  await writeFile(test.info().outputPath(isBrowser() ? 'k-web.json' : 'k-electron.json'), JSON.stringify(observed, null, 2))
  expect(observed.atoms.map((atom) => atom.label)).toEqual(['N', 'Cl'])
  expect(observed.atoms.find((atom) => atom.label === 'N')?.color).toBe('rgb(189, 23, 172)')
  expect(observed.atoms.find((atom) => atom.label === 'Cl')?.color).not.toBe('rgb(189, 23, 172)')
  expect(observed.selection?.atoms).toEqual(observed.atoms.map((atom) => atom.id))

  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  const colorRedone = await settledNitrogenPresentation(page)
  await writeFile(test.info().outputPath(isBrowser() ? 'multi-web.json' : 'multi-electron.json'), JSON.stringify(colorRedone, null, 2))
  expect(nitrogenCoordinates(colorRedone)).toEqual(nitrogenCoordinates(beforeAlign))
  expect(colorRedone.atoms.find((atom) => atom.label === 'Cl')?.color).not.toBe('rgb(189, 23, 172)')

  await page.keyboard.press('Control+y')
  const arrangementRedone = await settledNitrogenPresentation(page)
  expect(arrangementRedone.atoms.find((atom) => atom.label === 'N')?.x).toBeCloseTo(arrangementRedone.atoms.find((atom) => atom.label === 'Cl')!.x, 8)
  expect(arrangementRedone.atoms.find((atom) => atom.label === 'Cl')?.color).not.toBe('rgb(189, 23, 172)')

  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expectStructure(page, 3, 0)
  const beforeDelete = await presentationSnapshot(page)
  expect(beforeDelete.atoms.map((atom) => atom.label).sort()).toEqual(['Cl', 'N', 'O'])
  await writeFile(test.info().outputPath(isBrowser() ? 'before-delete-web.json' : 'before-delete-electron.json'), JSON.stringify(beforeDelete, null, 2))

  await page.keyboard.press('Control+y')
  await expectStructure(page, 2, 0)
  await page.keyboard.press('Control+y')
  const colorRebuilt = await settledNitrogenPresentation(page)
  expect(nitrogenCoordinates(colorRebuilt)).toEqual(nitrogenCoordinates(beforeAlign))
  await page.keyboard.press('Control+y')
  const arrangementRebuilt = await settledNitrogenPresentation(page)
  expect(arrangementRebuilt.atoms.find((atom) => atom.label === 'N')?.x).toBeCloseTo(arrangementRebuilt.atoms.find((atom) => atom.label === 'Cl')!.x, 8)
})

test('保存重开保持 N 颜色和跨历史相对位置', async () => {
  const { app, page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = (await canvas.boundingBox())!
  for (const [index, symbol] of ['O', 'N', 'Cl'].entries()) {
    await page.getByTestId(`mold-atom-${symbol}`).click()
    await canvas.click({ position: { x: 300 + index * 260, y: 220 + index * 140 } })
  }
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await dragCanvasRectangle(page, bounds, [220, 140], [380, 300])
  await page.keyboard.press('Delete')
  await expectStructure(page, 2, 0)
  await dragCanvasRectangle(page, bounds, [480, 280], [640, 440])
  await applyHexColor(page, '#BD17AC')
  await dragCanvasRectangle(page, bounds, [480, 280], [900, 580])
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(2)
  const beforeAlign = await presentationSnapshot(page)
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  const colorRedone = await settledNitrogenPresentation(page)
  expect(nitrogenCoordinates(colorRedone)).toEqual(nitrogenCoordinates(beforeAlign))

  const target = test.info().outputPath('saved.mold')
  if (app) await mockSaveDialog(app, target, 'mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('saved.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(target)
  }
  await expectTitleAfterSave(page, 'saved.mold')
  await expectStateAfterSave(page)
  await closeTab(page)
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, target)
  }
  const choosing = app ? undefined : page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
  if (choosing) await (await choosing).setFiles(target)
  const savedTab = page.locator('.document-tab').filter({ hasText: 'saved.mold' })
  await expect(savedTab).toHaveAttribute('aria-selected', 'true')
  await waitForTabEditor(page, savedTab)
  const reopened = await settledNitrogenPresentation(page)
  await writeFile(test.info().outputPath(isBrowser() ? 'saved-web.json' : 'saved-electron.json'), JSON.stringify(reopened, null, 2))
  const expectedRelative = nitrogenRelativeCoordinates(beforeAlign)
  const reopenedRelative = nitrogenRelativeCoordinates(reopened)
  expect(reopenedRelative.dx).toBeCloseTo(expectedRelative.dx, 5)
  expect(reopenedRelative.dy).toBeCloseTo(expectedRelative.dy, 5)
  expect(reopened.atoms.find((atom) => atom.label === 'Cl')?.color).not.toBe('rgb(189, 23, 172)')
})

test('重复左对齐不改动保存点或重做分支', async () => {
  const { app, page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = (await canvas.boundingBox())!
  for (const [index, symbol] of ['N', 'Cl'].entries()) {
    await page.getByTestId(`mold-atom-${symbol}`).click()
    await canvas.click({ position: { x: 300 + index * 260, y: 220 + index * 140 } })
  }
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await dragCanvasRectangle(page, bounds, [220, 140], [660, 440])
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()

  const target = test.info().outputPath('repeat.mold')
  if (app) await mockSaveDialog(app, target, 'mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('repeat.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(target)
  }
  await continueFromSavedCopy(page, target)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 100, y: 100 } })
  await page.getByTestId('mold-atom-C').click()
  await canvas.click({ position: { x: 900, y: 600 } })
  await expectStructure(page, 3, 0)
  await page.keyboard.press('Control+z')
  await expectStructure(page, 2, 0)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  const beforeRepeat = await presentationSnapshot(page)
  const engineHistory = () => page.evaluate(() => ({
    pointer: window.ketcher!.editor.historyPtr,
    undo: window.ketcher!.editor.historyPtr,
    redo: window.ketcher!.editor.historyStack.length - window.ketcher!.editor.historyPtr,
  }))
  const historyBeforeRepeat = await engineHistory()

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await dragCanvasRectangle(page, bounds, [220, 140], [400, 460])
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  const afterRepeat = await presentationSnapshot(page)
  const historyAfterRepeat = await engineHistory()
  console.log(`重复左对齐历史：${JSON.stringify({ historyBeforeRepeat, historyAfterRepeat })}`)
  await writeFile(test.info().outputPath(isBrowser() ? 'repeat-web.json' : 'repeat-electron.json'), JSON.stringify({ beforeRepeat, afterRepeat, historyBeforeRepeat, historyAfterRepeat }, null, 2))
  expect(nitrogenCoordinates(afterRepeat)).toEqual(nitrogenCoordinates(beforeRepeat))
  await expect.soft(page.getByTestId('document-state')).toHaveText('文档已保存')
  await page.screenshot({ path: test.info().outputPath('repeat-align.png'), fullPage: true })

  await page.keyboard.press('Control+y')
  await expectStructure(page, 3, 0)
  expect((await presentationSnapshot(page)).atoms.some((atom) => atom.label === 'C')).toBe(true)
})

test('两分子左对齐以最左对象为基准', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO.CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '左对齐', exact: true }).click()
  const minXs = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    return [...struct.atoms.values()].map((atom) => atom.pp.x)
  })
  const globalMin = Math.min(...minXs)
  expect(minXs.filter((value) => Math.abs(value - globalMin) < 0.05).length).toBeGreaterThanOrEqual(2)
})

test('结构透视第一次拖动即生效', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '结构透视' })).toBeVisible()
  const before = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.y))
  const slider = page.locator('input[aria-label="X轴倾斜"]')
  await slider.evaluate((element) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '30')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.y)))
    .not.toEqual(before)
})

test('工具首笔按单键、双键、单键切换并立即显示红框', async () => {
  const { page } = await launchApp()
  const sequence = [
    { testId: 'mold-bonds', y: 160, expected: [1], evidence: 'bond-1-single' },
    { testId: 'mold-bond-double', y: 260, expected: [1, 2], evidence: 'bond-2-double' },
    { testId: 'mold-bonds', y: 360, expected: [1, 2, 1], evidence: 'bond-3-single' },
    { testId: 'mold-bond-double', y: 460, expected: [1, 2, 1, 2], evidence: 'bond-4-double' },
    { testId: 'mold-bonds', y: 560, expected: [1, 2, 1, 2, 1], evidence: 'bond-5-single' },
  ]
  for (const step of sequence) {
    await page.locator('.left-tool-panel').getByTestId(step.testId).click()
    await expectToolActive(page, step.testId, step.evidence)
    await drawIndependentBond(page, step.y)
    await expect.poll(() => bondTypes(page)).toEqual(step.expected)
    console.log(`${step.evidence} 落笔后实际键级：${JSON.stringify(await bondTypes(page))}`)
  }
})

test('元素红框在落笔前更新，三栏互斥且首笔写入当前标签', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')

  await page.getByTestId('mold-atom-O').click()
  await expectToolActive(page, 'mold-atom-O', 'element-o')
  await canvas.click({ position: { x: 320, y: 200 } })
  await expect.poll(() => atomLabels(page)).toEqual(['O'])
  console.log(`O 落笔后实际元素：${JSON.stringify(await atomLabels(page))}`)

  await page.getByTestId('mold-atom-Cl').click()
  await expectToolActive(page, 'mold-atom-Cl', 'element-cl')
  await canvas.click({ position: { x: 480, y: 200 } })
  await expect.poll(() => atomLabels(page)).toEqual(['O', 'Cl'])
  console.log(`Cl 落笔后实际元素：${JSON.stringify(await atomLabels(page))}`)

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await expectToolActive(page, 'mold-select-rectangle', 'select-rectangle')
  await page.mouse.move(bounds.x + 260, bounds.y + 140)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 540, bounds.y + 260, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(2)

  await page.getByTestId('mold-select-lasso').click()
  await expectToolActive(page, 'mold-select-lasso', 'select-lasso')
  await page.mouse.move(bounds.x + 280, bounds.y + 130)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 560, bounds.y + 130, { steps: 3 })
  await page.mouse.move(bounds.x + 560, bounds.y + 280, { steps: 3 })
  await page.mouse.move(bounds.x + 280, bounds.y + 280, { steps: 3 })
  await page.mouse.move(bounds.x + 280, bounds.y + 130, { steps: 3 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(2)

  await page.getByTestId('mold-zoom-in').click()
  await expectToolActive(page, 'mold-select-lasso', 'zoom-keeps-lasso')

  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await expectToolActive(page, 'mold-bond-double', 'left-double-after-selection')
  await drawIndependentBond(page, 400)
  await expect.poll(() => bondTypes(page)).toEqual([2])

  const tabA = page.getByRole('tab').first()
  const originalA = await page.evaluate(() => window.ketcher!.getKet())
  const dirtyA = await tabA.locator('.document-tab-name').innerText()
  await page.getByTestId('new-document-tab').click()
  const tabB = page.getByRole('tab').nth(1)
  await waitForTabEditor(page, tabB)
  await page.getByTestId('mold-atom-O').click()
  await expectToolActive(page, 'mold-atom-O', 'tab-b-element-o')
  await canvas.click({ position: { x: 360, y: 180 } })
  await expect.poll(() => atomLabels(page)).toEqual(['O'])
  const originalB = await page.evaluate(() => window.ketcher!.getKet())
  const dirtyB = await tabB.locator('.document-tab-name').innerText()

  await tabA.locator('.document-tab-name').click()
  await waitForTabEditor(page, tabA)
  await expect.poll(() => page.evaluate(() => window.ketcher!.getKet())).toBe(originalA)
  await expect(tabA.locator('.document-tab-name')).toHaveText(dirtyA)
  await expect(tabB.locator('.document-tab-name')).toHaveText(dirtyB)
  await page.getByTestId('mold-atom-Cl').click()
  await expectToolActive(page, 'mold-atom-Cl', 'tab-a-element-cl')
  await canvas.click({ position: { x: 620, y: 560 } })
  await expect.poll(() => atomLabels(page)).toEqual(['O', 'Cl', 'C', 'C', 'Cl'])

  await tabB.locator('.document-tab-name').click()
  await waitForTabEditor(page, tabB)
  await expect.poll(() => page.evaluate(() => window.ketcher!.getKet())).toBe(originalB)
  await expect(tabB.locator('.document-tab-name')).toHaveText(dirtyB)
  console.log(`双标签结构与未保存标记：${JSON.stringify({ dirtyA, dirtyB, tabBUnchanged: true })}`)
})

test('元素红框在周期表与扩展表选定后于首笔前更新', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await expectToolActive(page, 'mold-bond-double', 'picker-initial-double')
  for (const kind of ['period', 'extended'] as const) {
    const trigger = page.getByTestId(`mold-${kind === 'period' ? 'period' : 'extended'}-table`)
    await trigger.click()
    await expect(page.getByTestId(`${kind}-picker`)).toBeVisible()
    await trigger.click()
    await expect(page.getByTestId(`${kind}-picker`)).toHaveCount(0)
    await expectToolActive(page, 'mold-bond-double', `${kind}-cancel`)
  }
  await expect.poll(() => atomLabels(page)).toEqual([])

  const selections = [
    { kind: 'period', option: 'period-element-O', active: 'mold-atom-O', label: 'O' },
    { kind: 'period', option: 'period-element-Ce', active: null, label: 'Ce' },
    { kind: 'extended', option: 'generic-A', active: 'mold-any-element', label: 'A' },
  ] as const
  for (const [index, selection] of selections.entries()) {
    await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
    await expectToolActive(page, 'mold-bond-double', `${selection.kind}-${selection.label}-before-open`)
    await page.getByTestId(`mold-${selection.kind === 'period' ? 'period' : 'extended'}-table`).click()
    const picker = page.getByTestId(`${selection.kind}-picker`)
    await picker.getByTestId(selection.option).click()
    await expect(picker).toHaveCount(0)
    await expectToolActive(page, selection.active, `${selection.kind}-${selection.label}-selected`)
    await canvas.click({ position: { x: 320 + index * 160, y: 220 } })
    await expect.poll(() => atomLabels(page)).toEqual(selections.slice(0, index + 1).map((item) => item.label))
    console.log(`${selection.kind} ${selection.label} 落笔后实际元素：${JSON.stringify(await atomLabels(page))}`)
  }
})

test('元素红框在任意元素点击后立即显示并连续绘制 A', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await expectToolActive(page, 'mold-bond-double', 'any-before-open')
  await page.locator('.right-element-panel .any-element').click()
  await expectToolActive(page, 'mold-any-element', 'any-selected')
  await canvas.click({ position: { x: 320, y: 220 } })
  await expect.poll(() => atomLabels(page)).toEqual(['A'])
  await expectToolActive(page, 'mold-any-element', 'any-after-first')
  await canvas.click({ position: { x: 480, y: 220 } })
  await expect.poll(() => atomLabels(page)).toEqual(['A', 'A'])
  await expectToolActive(page, 'mold-any-element', 'any-after-second')
  console.log(`任意元素连续两笔：${JSON.stringify(await atomLabels(page))}`)

  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await expectToolActive(page, 'mold-bond-double', 'any-back-to-double')
  await drawIndependentBond(page, 400)
  await expect.poll(() => bondTypes(page)).toEqual([2])
})

test('元素红框按 Esc 关闭元素表且首笔保留双键', async () => {
  const { page } = await launchApp()
  for (const [index, kind] of (['period', 'extended'] as const).entries()) {
    await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
    await page.getByTestId(`mold-${kind === 'period' ? 'period' : 'extended'}-table`).click()
    const picker = page.getByTestId(`${kind}-picker`)
    await expect(picker).toBeVisible()
    await page.keyboard.press('Escape')
    await page.screenshot({ path: test.info().outputPath(`${kind}-escape.png`), fullPage: true })
    await expect.soft(picker).toHaveCount(0)
    await expectToolActive(page, 'mold-bond-double', `${kind}-escape`)
    await drawIndependentBond(page, 160 + index * 100)
    await expect.poll(() => bondTypes(page)).toEqual(Array(index + 1).fill(2))
  }

  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await page.getByTestId('mold-period-table').click()
  await page.locator('.shell-brand').click()
  await expect(page.getByTestId('period-picker')).toHaveCount(0)
  await expectToolActive(page, 'mold-bond-double', 'period-noncanvas-cancel')
  await drawIndependentBond(page, 360)
  await expect.poll(() => bondTypes(page)).toEqual([2, 2, 2])

  await page.keyboard.press('Escape')
  await expectToolActive(page, 'mold-select-rectangle', 'escape-without-picker')
})

test('元素红框在缩写取消后保留苯基选区并恢复双键首笔', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await page.getByTestId('template-search').fill('苯基')
  const phenyl = page.getByTestId('template-select-group-ph')
  await phenyl.click()
  await expect(phenyl).toHaveAttribute('data-template-selected', 'true', { timeout: 15_000 })
  await canvas.click({ position: { x: 850, y: 550 } })
  await expectStructure(page, 6, 6)

  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 100, y: 100 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection())).toBeNull()
  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await expectToolActive(page, 'mold-bond-double', 'group-before-select-all')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^全选/ }).click()
  const selectionSnapshot = () => page.evaluate(() => {
    const selection = window.ketcher!.editor.selection()
    return selection ? {
      atoms: [...selection.atoms ?? []].sort((a, b) => a - b),
      bonds: [...selection.bonds ?? []].sort((a, b) => a - b),
    } : null
  })
  await expect.poll(selectionSnapshot).toEqual({ atoms: [0, 1, 2, 3, 4, 5], bonds: [0, 1, 2, 3, 4, 5] })
  const originalSelection = await selectionSnapshot()
  const originalKet = await page.evaluate(() => window.ketcher!.getKet())

  await page.getByTestId('mold-any-element').click()
  const confirmation = page.getByTestId('edit-abbreviation-window')
  await expect(confirmation).toBeVisible()
  await expectToolActive(page, 'mold-bond-double', 'group-any-pending')
  await page.screenshot({ path: test.info().outputPath('group-any.png'), fullPage: true })
  await confirmation.getByTestId('Cancel').click()
  await expect(confirmation).toHaveCount(0)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(originalKet)
  expect(await selectionSnapshot()).toEqual(originalSelection)
  await expectToolActive(page, 'mold-bond-double', 'group-after-cancel')
  await page.screenshot({ path: test.info().outputPath('group-cancel.png'), fullPage: true })

  await drawIndependentBond(page, 220)
  await expectStructure(page, 8, 7)
  await expect.poll(() => bondTypes(page)).toContain(2)
  await expect(page.getByText(/工具切换失败/)).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('group-cancel-next-stroke.png'), fullPage: true })
})

test('双键切回单键后下一根是单键', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  const drawBond = async (offsetY: number) => {
    const x = bounds.x + bounds.width * 0.4
    const y = bounds.y + offsetY
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 80, y, { steps: 6 })
    await page.mouse.up()
  }
  await page.locator('.left-tool-panel').getByTestId('mold-bond-double').click()
  await drawBond(200)
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).toEqual([2])
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  await drawBond(380)
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).toEqual([2, 1])
})

test('全览画布回到 100% 并居中', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-out').click()
  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-fit').click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.5)
  const offset = await page.evaluate(() => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const atoms = [...editor.struct().atoms.values()].map((atom) => atom.pp)
    const center = {
      x: (Math.min(...atoms.map((point) => point.x)) + Math.max(...atoms.map((point) => point.x))) / 2,
      y: (Math.min(...atoms.map((point) => point.y)) + Math.max(...atoms.map((point) => point.y))) / 2,
    }
    const canvas = { x: center.x * render.options.microModeScale, y: center.y * render.options.microModeScale }
    const rect = render.clientArea.getBoundingClientRect()
    return {
      x: Math.abs(rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom - (rect.left + rect.width / 2)),
      y: Math.abs(rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom - (rect.top + rect.height / 2)),
    }
  })
  expect(offset.x).toBeLessThan(40)
  expect(offset.y).toBeLessThan(40)
})

test('画完键后切到矩形选择会选中刚画对象', async () => {
  const { page } = await launchApp()
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  const x = bounds.x + bounds.width * 0.5
  const y = bounds.y + bounds.height * 0.5
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 80, y, { steps: 6 })
  await page.mouse.up()
  await expectStructure(page, 2, 1)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(2)
})

test('苯环模板、结构美化和排列', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)
  await page.getByTestId('mold-layout').click()
  await expect(page.locator('.error-toast')).toHaveCount(0)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '水平居中', exact: true }).click()
  await expectStructure(page, 6, 6)
})

test('画布内文本创建与编辑', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvas.click({ position: { x: 320, y: 230 } })
  await page.getByTestId('inline-text-editor').fill('苯环标注')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  await page.locator('.editor-tab-content.active [data-text-id]').first().click()
  await expect(page.getByTestId('inline-text-editor')).toHaveText('苯环标注')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('inline-text-editor')).toHaveCount(0)
})

test('括号绘制、撤销和网格开关', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 250, bounds!.y + 150)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 310, bounds!.y + 230, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.bracket-path')).toHaveCount(0)
  await page.keyboard.press('Control+y')
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  await expect(page.getByTestId('mold-grid')).toBeVisible()
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  await expect(page.getByTestId('mold-grid')).toHaveCount(0)
})

test('模板库二级面板与标签页', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-template-lib').click()
  await expect(page.getByTestId('template-panel')).toBeVisible()
  await page.getByTestId('template-group-Aromatics').click()
  await expect(page.getByTestId('template-structure-panel')).toBeVisible()
  await page.getByTitle('关闭模板结构').click()
  await page.getByTitle('收起模板库').click()
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
})

test('CDX 原始二进制与历史文本都可打开，并按标准二进制保存', async () => {
  const { page, app } = await launchApp()
  const binary = await readFile(path.resolve('tests/fixtures/ethanol.cdx'))
  expect(binary.subarray(0, 8).toString('ascii')).toBe('VjCD0100')
  await mkdir(test.info().outputDir, { recursive: true })
  for (const [name, data] of [['binary.cdx', binary], ['legacy.cdx', Buffer.from(binary.toString('base64'))]] as const) {
    const file = test.info().outputPath(name)
    if (app) {
      await writeFile(file, data)
      await app.evaluate(({ dialog }, target) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
      }, file)
    }
    const chooser = app ? undefined : page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
    if (chooser) await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: data })
    await expect(page).toHaveTitle(name + ' - 分子设计（MolDesign）')
    await expectStructure(page, 3, 2)
    const download = app ? undefined : page.waitForEvent('download')
    await saveThroughToolbar(page)
    const saved = download ? (await (await download).path())! : file
    await expect.poll(async () => (await readFile(saved)).subarray(0, 8).toString('ascii')).toBe('VjCD0100')
  }
})

test('NMR 苯氢信号为绿色 7.36', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmrPage = await openNmr(page, '1H')
  await expect(nmrPage.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(nmrPage).locator('.nmr-shift-label')).toHaveCount(1)
  expect(await nmrContent(nmrPage).locator('.nmr-shift-label').evaluate((node) => node.childNodes[0]?.textContent)).toBe('7.36')
  await expect(nmrContent(nmrPage).locator('.nmr-shift-label')).toHaveAttribute('fill', '#2e7d32')
})

test('保存并重开 MOLD，格式与结构保持', async () => {
  const { page, app } = await launchApp()
  await drawBenzene(page)
  const directory = path.resolve('test-results', 'core-electron')
  await mkdir(directory, { recursive: true })
  const nativePath = path.join(directory, 'core-roundtrip.mold')
  let filePath = nativePath
  const downloadEvent = app ? undefined : page.waitForEvent('download')
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
    }, nativePath)
  }
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[name="filename"]').fill('core-roundtrip.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    filePath = (await (await downloadEvent!).path())!
  }
  await expectTitleAfterSave(page, 'core-roundtrip.mold')
  const bytes = await readFile(filePath)
  expect(JSON.parse(strFromU8(unzipSync(bytes)['content.ket']))).toHaveProperty('root')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^新建/ }).click()
  await expectStructure(page, 0, 0)
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, nativePath)
  }
  const chooserEvent = app ? undefined : page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
  if (!app) await (await chooserEvent!).setFiles({ name: 'core-roundtrip.mold', mimeType: 'application/octet-stream', buffer: bytes })
  await expectStructure(page, 6, 6)
  await expect(page).toHaveTitle('core-roundtrip.mold - 分子设计（MolDesign）')
})

test('NMR 先弹窗后计算，载入态立即可见', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmrPage = await openNmr(page, '13C')
  await expect(nmrPage.getByTestId('nmr-modal')).toBeVisible({ timeout: 5000 })
  await expect(nmrPage.getByTestId('nmr-loading-text')).toBeVisible()
  await expect(nmrContent(nmrPage).locator('.nmr-shift-label').first()).toBeVisible({ timeout: 60_000 })
  expect(await nmrPage.evaluate(() => document.documentElement.dataset.nmrTransport)).toBe('worker')
})

test('文本编辑中 Ctrl+Z 与 Ctrl+A 只作用于文字', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 360, y: 240 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await page.keyboard.type('AB')
  await expect(editor).toHaveText('AB')
  await page.keyboard.press('Control+z')
  await expect(editor).not.toHaveText('AB')
  await expectStructure(page, 3, 2)
  await page.keyboard.press('Control+a')
  expect(await page.evaluate(() => window.ketcher!.editor.selection())).toBeNull()
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
})

test('文本编辑中 Ctrl+C 与 Ctrl+V 使用浏览器原生剪贴板', async () => {
  const { page } = await launchApp()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 360, y: 240 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await page.keyboard.type('XY')
  await expect(editor).toHaveText('XY')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Control+v')
  await expect(editor).toHaveText('XYXY')
  await expectStructure(page, 0, 0)
  await page.keyboard.press('Escape')
})

test('能力门控隐藏 Office，关于中说明浏览器限制', async () => {
  const { page } = await launchApp()
  await expect(page.locator('.window-controls')).toHaveCount(isBrowser() ? 0 : 1)
  await page.getByRole('button', { name: /^复制/ }).click({ delay: 550 })
  await expect(page.locator('.toolbar-dropdown').getByRole('button', { name: /^复制 Ctrl\+C$/ })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  if (isBrowser()) {
    await page.locator('.menu-primary').getByRole('button', { name: '工具' }).click()
    await expect(page.locator('.menu-command-list')).not.toContainText('旧版 Office')
    await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
    await expect(page.locator('.menu-command-list').getByRole('button', { name: /^复制 Ctrl\+C$/ })).toHaveCount(1)
  }
  await page.locator('.menu-primary').getByRole('button', { name: '帮助' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '关于 MolDesign' }).click()
  await expect(page.getByRole('dialog')).toContainText('Apache License 2.0')
  if (isBrowser()) await expect(page.getByTestId('about-product')).toContainText('浏览器版（不支持 Office 嵌入编辑）')
})
