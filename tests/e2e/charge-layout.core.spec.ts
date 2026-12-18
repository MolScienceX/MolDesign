import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync, strFromU8 } from 'fflate'
import { launchApp, closeApps, waitForTabEditor } from './helpers'
import { openStyleSettings, exportSvg, saveMold, openFile } from './helpers/documentStyle'

test.afterEach(closeApps)
test.setTimeout(110_000)

async function chain(page: Page) {
  await page.evaluate(() => window.ketcher!.setMolecule('CCCCCCCCO'))
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.waitForTimeout(250)
}

async function position(page: Page, id: number) {
  return page.evaluate(id => {
    const editor = window.ketcher!.editor
    const atom = editor.struct().atoms.get(id)!
    const { clientArea, options, viewBox } = editor.render
    const rect = clientArea.getBoundingClientRect()
    return {
      x: rect.x + (atom.pp.x * options.microModeScale - viewBox.minX) * options.zoom,
      y: rect.y + (atom.pp.y * options.microModeScale - viewBox.minY) * options.zoom,
      charge: atom.charge, radical: atom.radical, scale: options.microModeScale * options.zoom,
    }
  }, id)
}

const sign = (page: Page, id: number) => page.locator(`[data-ketcher-editor]:visible text[data-charge-atom="${id}"]`)
const circle = (page: Page, id: number) => page.locator(`[data-ketcher-editor]:visible [data-mark-key="charge:${id}"]`)
async function mark(page: Page, id: number, polarity: string, kind = '') {
  const tool = page.getByTestId('mold-charge-' + polarity)
  if (kind) {
    await tool.click({ delay: 550 })
    await page.getByTestId('mold-charge-' + polarity + '-' + kind).click()
  } else await tool.click()
  const p = await position(page, id)
  await page.mouse.click(p.x, p.y)
  await page.mouse.move(310, 220)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await expect(sign(page, id)).toBeVisible()
}

async function center(page: Page, id: number) {
  const box = (await sign(page, id).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('F-048 带圈默认与紧凑图标，拐点空位、氧标签和自由基离子', async ({}, info) => {
  const { page } = await launchApp()
  await chain(page)
  await expect(page.locator('[data-tool-group="shapes"]')).toHaveCSS('border-top-width', '0px')
  await expect(page.locator('[data-tool-group="annotation"]')).toHaveCSS('border-top-width', '1px')
  for (const [id, polarity] of [[1, 'plus'], [2, 'minus']] as const) {
    const button = page.getByTestId('mold-charge-' + polarity)
    await expect(button).toHaveAccessibleName(polarity === 'plus' ? '带圈正号' : '带圈负号')
    await button.click({ delay: 550 })
    const menu = page.locator('.tool-children-popover')
    await expect(menu).toHaveText('')
    await expect(menu.getByRole('menuitem')).toHaveCount(3)
    expect((await menu.boundingBox())!.width).toBeLessThan(60)
    for (const item of await menu.getByRole('menuitem').all()) {
      const name = await item.getAttribute('title')
      expect(name).toBeTruthy()
      await expect(item).toHaveAccessibleName(name!)
    }
    await page.keyboard.press('Escape')
    await mark(page, id, polarity)
    const atom = await position(page, id)
    expect(atom.charge).toBe(id === 1 ? 1 : -1)
    const next = await position(page, id + 1)
    const box = (await circle(page, id).boundingBox())!
    const p = await center(page, id)
    expect(box.width).toBeLessThan(atom.scale * 0.65)
    expect(Math.hypot(p.x - box.x - box.width / 2, p.y - box.y - box.height / 2)).toBeLessThan(0.5)
    expect(Math.abs(p.x - atom.x)).toBeLessThan(0.5)
    expect((next.y - atom.y) * (p.y - atom.y)).toBeLessThan(0)
    expect(Math.abs(p.y - atom.y)).toBeGreaterThan(box.height / 2 + 2)
  }
  await mark(page, 8, 'minus')
  const oxygen = (await page.locator('[data-ketcher-editor]:visible text[data-atom-id="8"]').first().boundingBox())!
  const minus = (await circle(page, 8).boundingBox())!
  expect(minus.x > oxygen.x + oxygen.width || minus.y + minus.height < oxygen.y).toBe(true)
  for (const [id, polarity] of [[4, 'plus'], [6, 'minus']] as const) {
    await mark(page, id, polarity, 'radical')
    const ion = await position(page, id)
    expect(ion.radical).toBe(2)
    const p = await center(page, id)
    const dot = (await page.locator(`[data-charge-dot="${id}"]`).boundingBox())!
    expect(Math.abs(p.y - dot.y - dot.height / 2)).toBeLessThan(0.6)
    expect(dot.x).toBeGreaterThan(p.x + 2)
  }
  await page.screenshot({ path: info.outputPath('ions.png') })
})

test('F-048 拖动只改电荷，取消、撤销和自动复位保留化学值', async () => {
  const { page } = await launchApp()
  await chain(page)
  await mark(page, 2, 'plus')
  const a = await position(page, 2)
  const p = await center(page, 2)
  const drag = async (cancel: boolean) => {
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(p.x + 9, p.y - 3, { steps: 7 })
    await expect.poll(async () => (await center(page, 2)).x).toBeCloseTo(p.x + 9, 0)
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  await drag(true)
  await expect.poll(async () => (await center(page, 2)).y).toBeCloseTo(p.y, 0)
  await drag(false)
  expect(await position(page, 2)).toEqual(a)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await center(page, 2)).x).toBeCloseTo(p.x, 0)
  await page.keyboard.press('Control+y')
  await expect.poll(async () => (await center(page, 2)).y).toBeCloseTo(p.y - 3, 0)
  const moved = await center(page, 2)
  await page.mouse.click(moved.x, moved.y)
  await page.getByRole('button', { name: '自动位置' }).click()
  await expect.poll(async () => (await center(page, 2)).x).toBeCloseTo(p.x, 0)
  expect(await position(page, 2)).toEqual(a)
})

test('F-048 图稿与单个大小分开，另存关闭重开及 SVG 不丢调整', async ({}, info) => {
  const { page, app } = await launchApp()
  await chain(page)
  await mark(page, 2, 'plus')
  await mark(page, 5, 'minus')
  const dialog = await openStyleSettings(page)
  await dialog.getByRole('slider', { name: '电荷大小' }).fill('125')
  const preview = dialog.getByTestId('style-preview-canvas').locator('img')
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  expect(decodeURIComponent(await preview.getAttribute('src') ?? '')).toContain('data-charge-scale="125"')
  await dialog.getByTestId('apply-settings').click()
  await expect(sign(page, 5)).toHaveAttribute('data-charge-scale', '125')
  await expect(sign(page, 2)).toHaveAttribute('data-charge-scale', '125')
  const p = await center(page, 2)
  await page.mouse.click(p.x, p.y)
  const slider = page.getByTestId('charge-control').getByRole('slider')
  await slider.focus()
  await slider.press('ArrowLeft')
  await expect(sign(page, 2)).toHaveAttribute('data-charge-scale', '120')
  await expect(sign(page, 5)).toHaveAttribute('data-charge-scale', '125')
  const q = await center(page, 2)
  await page.mouse.move(q.x,q.y)
  await page.mouse.down()
  await page.mouse.move(q.x - 9, q.y - 1, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await center(page, 2)).x).toBeCloseTo(q.x - 9, 0)
  const file = info.outputPath('charges.mold')
  await saveMold(page, app, file)
  const zip = unzipSync(await readFile(file))
  const labels = JSON.parse(strFromU8(zip['styling.json']))
  expect(JSON.stringify(labels)).toContain('"chargeScale":120')
  expect(JSON.stringify(labels)).toContain('"chargeOffset"')
  expect(JSON.parse(strFromU8(zip['manifest.json'])).extensions.style.chargeScale).toBe(125)
  await page.locator('.document-tab.active .document-tab-close').click()
  await expect(page).not.toHaveTitle(/charges\.mold/)
  await openFile(page, app, file)
  await expect(sign(page, 2)).toHaveAttribute('data-charge-scale', '120')
  await expect(sign(page, 5)).toHaveAttribute('data-charge-scale', '125')
  const offset = Number(await sign(page, 2).getAttribute('data-charge-x'))
  expect(offset).toBeCloseTo(-9 / (await position(page, 2)).scale, 1)
  const raw = await exportSvg(page, app, info.outputPath('charges.svg'))
  const radii = await page.evaluate(xml => [...new DOMParser().parseFromString(xml, 'image/svg+xml')
    .querySelectorAll('.mold-charge-circle')].map(n => Number(n.getAttribute('r'))).sort(), raw)
  expect(radii).toHaveLength(2)
  expect(radii[0]).toBeCloseTo(6.24, 2)
  expect(radii[1]).toBeCloseTo(6.5, 2)
})

test('F-048 鼠标缩放单个电荷、恢复图稿、取消与切稿隔离', async ({}, info) => {
  const { page, app } = await launchApp()
  await chain(page)
  await mark(page, 2, 'plus')
  const point = await center(page, 2)
  const atom = await position(page, 2)
  await page.mouse.click(point.x, point.y)
  const control = page.getByTestId('charge-control')
  const slider = control.getByRole('slider')
  await expect(slider).toBeVisible()
  await page.screenshot({ path: info.outputPath('individual-size.png') })
  const box = (await slider.boundingBox())!
  await page.mouse.move(box.x + 0.34 * box.width, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 0.72 * box.width, box.y + box.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect(control).toHaveCount(0)
  const size = () => sign(page, 2).getAttribute('data-charge-scale').then(Number)
  await expect.poll(size).toBeGreaterThan(145)
  const enlarged = await size()
  await page.keyboard.press('Control+z')
  await expect.poll(size).toBe(100)
  await page.keyboard.press('Control+y')
  await expect.poll(size).toBe(enlarged)
  const p = await center(page, 2)
  await page.mouse.click(p.x, p.y)
  await control.getByRole('button', { name: '跟随图稿大小' }).click()
  await expect.poll(size).toBe(100)
  expect(await position(page, 2)).toEqual(atom)
  const relative = async () => {
    const a = await position(page, 2)
    const b = await center(page, 2)
    return (b.y - a.y) / a.scale
  }
  const initial = await relative()
  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  await page.waitForTimeout(180)
  expect(await relative()).toBeCloseTo(initial, 2)
  const tabs = page.getByRole('tab')
  if (app) {
    await page.keyboard.press('Control+n')
    await waitForTabEditor(page, tabs.nth(1))
    await expect(page.getByTestId('editor-status')).toHaveText(/已就绪|editor ready/)
    await tabs.first().locator('.document-tab-name').click()
    await waitForTabEditor(page, tabs.first())
    await expect(sign(page, 2)).toBeVisible()
  }
  for (const mode of ['blur', 'pointercancel', ...(app ? ['switch'] : [])]) {
    const q = await center(page, 2)
    await page.mouse.move(q.x, q.y)
    await page.mouse.down()
    await page.mouse.move(q.x - 12, q.y + 30, { steps: 7 })
    await expect.poll(relative).toBeGreaterThan(initial + 0.25)
    if (mode === 'switch') {
      await page.keyboard.press('Control+Tab')
      await waitForTabEditor(page, tabs.nth(1))
      await expect(sign(page, 2)).toHaveCount(0)
      await page.keyboard.press('Control+Tab')
      await waitForTabEditor(page, tabs.first())
      await expect(sign(page, 2)).toBeVisible()
    } else if (mode === 'pointercancel') {
      await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 })))
    } else await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.mouse.up()
    await expect.poll(relative).toBeCloseTo(initial, 2)
  }
  await page.keyboard.press('Control+z')
  await expect.poll(size).toBe(enlarged)
})

test('F-050 独立自由基与孤对电子分别缩放、移动及关闭重开', async ({}, info) => {
  const { page, app } = await launchApp()
  await chain(page)
  const tool = page.getByTestId('mold-radical')
  const markers = [
    { id: 2, kind: 'radical', title: '自由基大小', count: 1, width: 4.95 },
    { id: 6, kind: 'lonePair', title: '孤对电子大小', count: 2, width: 3.75 },
  ]
  const dots = (kind: string) => page.locator('[data-ketcher-editor]:visible circle[data-electron-kind="' + kind + '"]')
  for (const { id, kind, count, width, title } of markers) {
    const atom = await position(page, id)
    if (id === 2) await tool.click()
    else {
      await tool.click({ delay: 550 })
      await page.getByTestId('mold-lone-pair').click()
    }
    await page.mouse.click(atom.x, atom.y)
    await page.mouse.move(310, 220)
    await expect(dots(kind)).toHaveCount(count)
    const dot = dots(kind).first()
    const b = (await dot.boundingBox())!
    expect(b.width).toBeCloseTo(width, 1)
    const original = await position(page, id)
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    const slider = page.getByRole('slider', { name: title })
    await expect(slider).toBeVisible()
    await slider.press('ArrowRight')
    await expect(dot).toHaveAttribute('data-electron-scale', '105')
    const p = (await dot.boundingBox())!
    for (const cancel of [true, false]) {
      await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2)
      await page.mouse.down()
      await page.mouse.move(p.x + p.width / 2 + 8, p.y + p.height / 2 - 4, { steps: 7 })
      if (cancel) await page.keyboard.press('Escape')
      await page.mouse.up()
      await expect.poll(async () => (await dot.boundingBox())!.x).toBeCloseTo(p.x + (cancel ? 0 : 8), 0)
    }
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await dot.boundingBox())!.x).toBeCloseTo(p.x, 0)
    await page.keyboard.press('Control+y')
    await expect.poll(async () => (await dot.boundingBox())!.x).toBeCloseTo(p.x + 8, 0)
    expect(await position(page, id)).toEqual(original)
  }
  const file = info.outputPath('electrons.mold')
  await saveMold(page, app, file)
  const styles = strFromU8(unzipSync(await readFile(file))['styling.json'])
  for (const {kind} of markers) expect(styles).toContain(kind + 'Offset')
  await page.locator('.document-tab.active .document-tab-close').click()
  await openFile(page, app, file)
  expect((await position(page, 2)).radical).toBe(2)
  const svg = await exportSvg(page, app, info.outputPath('electrons.svg'))
  for (const {kind, count} of markers) {
    await expect(dots(kind)).toHaveCount(count)
    await expect(dots(kind).first()).toHaveAttribute('data-electron-scale', '105')
    expect(svg).toContain('data-electron-kind="' + kind + '"')
    expect(Number(await dots(kind).first().getAttribute('data-electron-x'))).toBeCloseTo(8 / 28.8, 1)
  }
})

test('F-056 同一原子的标记中心限于 0.75 键长，越界、折返、缩放与持久化', async ({}, info) => {
  const { page, app } = await launchApp()
  await chain(page)
  const electron = page.getByTestId('mold-radical')
  for (const id of [1, 3]) {
    if (id === 1) await electron.click()
    else {
      await electron.click({ delay: 550 })
      await page.getByTestId('mold-lone-pair').click()
    }
    const a = await position(page, id)
    await page.mouse.click(a.x, a.y)
    await page.mouse.move(320, 250)
  }
  await mark(page, 4, 'plus')
  await mark(page, 5, 'minus', 'plain')
  await mark(page, 6, 'plus', 'radical')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const cases = [[1, 'radical'], [3, 'lonePair'], [4, 'charge'], [5, 'charge'], [6, 'charge']] as const
  const get = (id: number, kind: string) => kind === 'charge' ? sign(page, id) :
    page.locator('[data-ketcher-editor]:visible circle[data-electron-atom="' + id + '"]').first()
  for (const [id, kind] of cases) {
    await page.evaluate(zoom => window.ketcher!.editor.zoom(zoom), id % 2 === 0 ? 2 : 1.5)
    await page.waitForTimeout(150)
    const atom = await position(page, id)
    const node = get(id, kind)
    const prefix = kind === 'charge' ? 'data-charge-' : 'data-electron-'
    const offset = async () => ({ x: Number(await node.getAttribute(prefix + 'x')), y: Number(await node.getAttribute(prefix + 'y')) })
    const initial = await offset()
    const p = (await node.boundingBox())!
    const x = p.x + p.width / 2 - initial.x * atom.scale
    const y = p.y + p.height / 2 - initial.y * atom.scale
    await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2)
    await page.mouse.down()
    await page.mouse.move(x + 120, y - 160, { steps: 8 })
    await expect.poll(async () => (await offset()).x).toBeCloseTo(0.45, 2)
    expect((await offset()).y).toBeCloseTo(-0.6, 2)
    await page.mouse.move(x + 0.15 * atom.scale, y - 0.5 * atom.scale, { steps: 4 })
    await expect.poll(async () => (await offset()).x).toBeCloseTo(0.15, 2)
    expect((await offset()).y).toBeCloseTo(-0.5, 2)
    await page.mouse.move(x, y - 210, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => (await offset()).y).toBeCloseTo(-0.75, 3)
    expect((await node.boundingBox())!.y - p.y).toBeCloseTo((-0.75 - initial.y) * atom.scale, 0)
    expect(await position(page, id)).toEqual(atom)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await offset()).y).toBeCloseTo(initial.y, 3)
    await page.keyboard.press('Control+y')
    await expect.poll(async () => (await offset()).y).toBeCloseTo(-0.75, 3)
  }
  const file = info.outputPath('bounded.mold')
  await saveMold(page, app, file)
  const { atomLabels } = JSON.parse(strFromU8(unzipSync(await readFile(file))['styling.json'])).colorOverrides[0]
  await page.locator('.document-tab.active .document-tab-close').click()
  await openFile(page, app, file)
  const xml = await exportSvg(page, app, info.outputPath('bounded.svg'))
  for (const [id, kind] of cases) {
    const point = atomLabels[id][kind + 'Offset']
    expect(Math.hypot(point.x, point.y)).toBeCloseTo(0.75, 5)
    const key = kind === 'charge' ? 'data-charge-y' : 'data-electron-y'
    expect(Number(await get(id, kind).getAttribute(key))).toBeCloseTo(-0.75, 3)
    const exported = await page.evaluate(({ xml, id, key }) => {
      const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
      const selector = '[' + key.replace('-y', '-atom') + '="' + id + '"]'
      return [...doc.querySelectorAll(selector)].map(node => Number(node.getAttribute(key)))
    }, { xml, id, key })
    expect(exported).toHaveLength(kind === 'lonePair' ? 2 : 1)
    for (const y of exported) expect(y).toBeCloseTo(point.y, 5)
  }
})
