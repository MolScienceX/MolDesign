import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, isBrowser, launchApp, mockSaveDialog, saveThroughToolbar } from './helpers'

test.afterEach(closeApps)

async function loadChain(page: Page): Promise<void> {
  await page.evaluate(() => window.ketcher!.setMolecule('CCCC'))
  await page.waitForTimeout(250)
}

async function atomState(page: Page, index: number) {
  return page.evaluate((atomIndex) => {
    const atom = [...window.ketcher!.editor.struct().atoms.values()][atomIndex] as unknown as {
      charge?: number | null; radical?: number; label?: string
    }
    return { charge: atom.charge ?? 0, radical: atom.radical ?? 0, label: atom.label ?? '' }
  }, index)
}

async function atomPoint(page: Page, index: number) {
  return page.evaluate((atomIndex) => {
    const atom = [...window.ketcher!.editor.struct().atoms.values()][atomIndex]
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    return {
      x: rect.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, index)
}

async function chooseChild(page: Page, parent: string, child: string): Promise<void> {
  await page.getByTestId(`mold-${parent}`).click({ delay: 550 })
  await page.getByTestId(`mold-${child}`).click()
}

async function clickAtom(page: Page, index: number): Promise<void> {
  const point = await atomPoint(page, index)
  await page.mouse.click(point.x, point.y)
  await page.waitForTimeout(150)
}

test('T06 charge: plain and circled same-sign do not stack, radical ions keep both states', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await loadChain(page)

  await chooseChild(page, 'charge-plus', 'charge-plus-plain')
  await clickAtom(page, 1)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 0 })
  expect(await page.locator('.mold-charge-circle').count()).toBe(0)

  await chooseChild(page, 'charge-plus', 'charge-plus-circle')
  await clickAtom(page, 1)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 0 })
  await expect(page.locator('.mold-charge-circle')).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath('t06-charge-circle.png') })

  await chooseChild(page, 'charge-plus', 'charge-plus-radical')
  await clickAtom(page, 1)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 2 })

  await chooseChild(page, 'charge-minus', 'charge-minus-plain')
  await clickAtom(page, 1)
  expect(await atomState(page, 1)).toMatchObject({ charge: -1, radical: 0 })
  await chooseChild(page, 'charge-minus', 'charge-minus-circle')
  await clickAtom(page, 1)
  expect(await atomState(page, 1)).toMatchObject({ charge: -1, radical: 0 })
  await expect(page.locator('.mold-charge-circle')).toHaveCount(1)

  await page.keyboard.press('Control+Z')
  await expect.poll(() => atomState(page, 1)).toMatchObject({ charge: -1, radical: 0 })
  await expect(page.locator('.mold-charge-circle')).toHaveCount(0)
})

test('T06 marks persist through .mold save and reopen', async ({}, testInfo) => {
  test.setTimeout(180_000)
  const { page, app } = await launchApp()
  test.skip(!app, '桌面文件对话框与 .mold 目标路径')
  await loadChain(page)
  await chooseChild(page, 'charge-plus', 'charge-plus-circle')
  await clickAtom(page, 1)
  await chooseChild(page, 'radical', 'lone-pair')
  await clickAtom(page, 1)
  await expect(page.locator('.mold-charge-circle')).toHaveCount(1)
  await expect(page.locator('.mold-lone-pair')).toHaveCount(2)

  const target = testInfo.outputPath('t06-marks.mold')
  if (app) await mockSaveDialog(app, target, 'mold')
  await saveThroughToolbar(page)
  await expect.poll(() => readFile(target).then(() => true, () => false)).toBe(true)
  const bytes = await readFile(target)
  const files = unzipSync(new Uint8Array(bytes))
  const styling = JSON.parse(strFromU8(files['styling.json'])) as {
    colorOverrides: Array<{ atomLabels?: Record<string, { chargeCircle?: boolean; lonePair?: boolean }> }>
  }
  expect(Object.values(styling.colorOverrides[0].atomLabels ?? {})).toEqual([
    expect.objectContaining({ chargeCircle: true, lonePair: true }),
  ])
  const ket = JSON.parse(strFromU8(files['content.ket'])) as {
    mol0: { atoms: Array<{ charge?: number; radical?: number }> }
  }
  expect(ket.mol0.atoms[1]).toMatchObject({ charge: 1 })

  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, target)
  }
  await page.getByRole('button', { name: '菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
  await expect(page).toHaveTitle('t06-marks.mold - 分子设计（MolDesign）')
  await expect(page.locator('.mold-charge-circle')).toHaveCount(1)
  await expect(page.locator('.mold-lone-pair')).toHaveCount(2)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 0 })
})

test('T06 R group menu places Me, Et and Ph as real abbreviations', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  for (const [child, name, count] of [['group-me', 'Me', 1], ['group-et', 'Et', 2], ['group-ph', 'Ph', 6]] as const) {
    await page.evaluate(() => window.ketcher!.setMolecule(''))
    await chooseChild(page, 'rgroup-label', child)
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 760, y: 480 } })
    await expect.poll(() => page.evaluate(async () => {
      const mol = JSON.parse(await window.ketcher!.getKet()).mol0 as { atoms: unknown[]; sgroups?: Array<{ name: string }> }
      return { atoms: mol.atoms.length, sgroups: mol.sgroups ?? [] }
    })).toMatchObject({ atoms: count, sgroups: [{ name }] })
  }
})

test('T06 radical and lone pair attach to the clicked atom', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await loadChain(page)
  await chooseChild(page, 'radical', 'radical-dot')
  await clickAtom(page, 1)
  expect(await atomState(page, 1)).toMatchObject({ radical: 2 })
  await chooseChild(page, 'radical', 'lone-pair')
  await clickAtom(page, 1)
  await expect(page.locator('.mold-lone-pair')).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('t06-radical-lone-pair.png') })
  expect(await atomState(page, 2)).toMatchObject({ charge: 0, radical: 0 })
  await page.keyboard.press('Control+z')
  await expect(page.locator('.mold-lone-pair')).toHaveCount(0)
  await page.keyboard.press('Control+y')
  await expect(page.locator('.mold-lone-pair')).toHaveCount(2)
  const before = await page.locator('.mold-lone-pair').first().getAttribute('cx')
  const point = await atomPoint(page, 1)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(point.x + 70, point.y + 20, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const after = await page.locator('.mold-lone-pair').first().getAttribute('cx')
  expect(after).not.toBe(before)
  expect(await atomState(page, 1)).toMatchObject({ radical: 2 })
})

for (const [tool, charge] of [['charge-plus', 1], ['charge-minus', -1]] as const) {
  test(`中性自由基改为普通离子与自由基离子 ${tool}`, async () => {
    const { page } = await launchApp()
    await loadChain(page)
    await chooseChild(page, 'radical', 'radical-dot')
    await clickAtom(page, 1)
    expect(await atomState(page, 1)).toMatchObject({ charge: 0, radical: 2 })
    await chooseChild(page, tool, `${tool}-plain`)
    await clickAtom(page, 1)
    expect(await atomState(page, 1)).toMatchObject({ charge, radical: 0 })
    await chooseChild(page, tool, `${tool}-radical`)
    await clickAtom(page, 1)
    expect(await atomState(page, 1)).toMatchObject({ charge, radical: 2 })
  })
}
