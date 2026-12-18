import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, launchApp, mockSaveDialog, saveThroughToolbar } from './helpers'

test.afterEach(closeApps)

/** 选择括号工具并等到底层覆盖层以 drawing 状态挂好，避免首笔在工具就绪前落下。 */
const chooseBracketTool = async (page: import('@playwright/test').Page, kind: 'square' | 'round' | 'curly') => {
  if (kind !== 'square') await page.getByTestId('mold-bracket-square').click({ delay: 550 })
  await page.locator('.left-tool-panel').getByTestId(`mold-bracket-${kind}`).click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', `bracket.${kind}`)
  await expect(page.locator('.mold-bracket-layer.drawing')).toHaveCount(1)
}

const drawBracket = async (page: import('@playwright/test').Page) => {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await chooseBracketTool(page, 'square')
  await page.mouse.move(box.x + 300, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 380, box.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]').first()).toBeVisible()
}

const bracketTransform = async (page: import('@playwright/test').Page) =>
  page.locator('[data-bracket-id] .bracket-path').first().getAttribute('transform')

// 方括号中心是空的，热区只在竖臂上：用 path 中点（真实在描边上）精确定位
const rightClickBracket = async (page: import('@playwright/test').Page) => {
  const point = await page.locator('[data-bracket-id] path[stroke="transparent"]').first().evaluate((element) => {
    const path = element as SVGPathElement
    const middle = path.getPointAtLength(path.getTotalLength() / 2)
    const matrix = path.getScreenCTM()
    if (!matrix) throw new Error('括号不可见')
    const screen = new DOMPoint(middle.x, middle.y).matrixTransform(matrix)
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await expect(page.locator('.context-menu')).toContainText('旋转 90°')
}

test('结构和括号一起对齐或分布，单步撤销恢复原位置', async () => {
  const { page } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = (await canvas.boundingBox())!
  await page.getByTestId('mold-atom-C').click()
  await canvas.click({ position: { x: 190, y: 170 } })
  await canvas.click({ position: { x: 740, y: 385 } })
  await drawBracket(page)
  const snapshot = () => page.evaluate(() => ({
    atoms: [...window.ketcher!.editor.struct().atoms.values()].map(({ pp }) => ({ x: pp.x, y: pp.y })),
    brackets: [...document.querySelectorAll('[data-bracket-id] .bracket-path')].map((node) => node.getAttribute('transform')),
  }))
  for (const command of ['顶端对齐', '横向分布']) {
    await page.getByTestId('mold-bottom-toolbar').getByTestId('mold-select-rectangle').click()
    await page.mouse.move(bounds.x + 140, bounds.y + 125)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 800, bounds.y + 435, { steps: 8 })
    await page.mouse.up()
    await expect(page.locator('.bracket-path.selected')).toHaveCount(2)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length)).toBe(2)
    const before = await snapshot()
    await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
    await page.getByRole('button', { name: command, exact: true }).click()
    await expect.poll(async () => (await snapshot()).brackets).not.toEqual(before.brackets)
    const after = await snapshot()
    if (command === '顶端对齐') expect(after.atoms[0].y).toBeCloseTo(after.atoms[1].y)
    else expect(after.atoms).toEqual(before.atoms)
    await page.keyboard.press('Control+z')
    await expect.poll(snapshot).toEqual(before)
  }
})

test('右键旋转 90°/180°，撤销只回退一步', async () => {
  const { page } = await launchApp()
  await drawBracket(page)
  await rightClickBracket(page)
  await page.locator('.context-menu').getByRole('menuitem', { name: '旋转 90°' }).click()
  await expect.poll(() => bracketTransform(page)).toContain('rotate(90')
  await rightClickBracket(page)
  await page.locator('.context-menu').getByRole('menuitem', { name: '旋转 90°' }).click()
  await expect.poll(() => bracketTransform(page)).toContain('rotate(180')
  await page.keyboard.press('Control+z')
  await expect.poll(() => bracketTransform(page)).toContain('rotate(90')
})

test('旋转后框选与橡皮仍能命中', async () => {
  const { page } = await launchApp()
  await drawBracket(page)
  const bracket = page.locator('[data-bracket-id]').first()
  await rightClickBracket(page)
  await page.locator('.context-menu').getByRole('menuitem', { name: '旋转 90°' }).click()
  await expect.poll(() => bracketTransform(page)).toContain('rotate(90')

  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  // 等左栏确认工具已切换、BracketLayer 重新挂载后再框选，避免 effect 尚未挂上就拖动
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'select:rectangle')
  await page.waitForTimeout(200)
  await page.mouse.move(box.x + 260, box.y + 160)
  await page.mouse.down()
  await page.mouse.move(box.x + 430, box.y + 340, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2, { timeout: 10_000 })

  await page.locator('.left-tool-panel').getByTestId('mold-erase').click()
  await page.mouse.move(box.x + 250, box.y + 250)
  await page.mouse.down()
  await page.mouse.move(box.x + 420, box.y + 250, { steps: 10 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toHaveCount(0)
})

test('保存的 graphics.json 只记录非 0 角度', async () => {
  const { app, page } = await launchApp()
  await drawBracket(page)
  await rightClickBracket(page)
  await page.locator('.context-menu').getByRole('menuitem', { name: '旋转 90°' }).click()
  await expect.poll(() => bracketTransform(page)).toContain('rotate(90')

  const target = path.resolve('test-results', 'bracket-rotate.mold')
  const download = app ? undefined : page.waitForEvent('download')
  if (app) await mockSaveDialog(app, target, 'mold')
  await saveThroughToolbar(page)
  let saved = target
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[name="filename"]').fill('bracket-rotate.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    saved = (await (await download!).path())!
  }
  await expect(page).toHaveTitle('bracket-rotate.mold - 分子设计（MolDesign）')
  const files = unzipSync(await readFile(saved))
  const graphics = JSON.parse(strFromU8(files['graphics.json'])) as { brackets: Array<{ angle?: number }> }
  expect(graphics.brackets).toHaveLength(1)
  expect(graphics.brackets[0].angle).toBe(90)
})

const beginSelect = async (page: import('@playwright/test').Page) => {
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'select:rectangle')
  await page.waitForTimeout(200)
}

test('只 down/up 两点也按选择矩形选中括号', async () => {
  const { page } = await launchApp()
  await drawBracket(page)
  await beginSelect(page)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  // 只派发一次 pointerdown 和一次 pointerup（中间无 pointermove），覆盖 polygon.length===2 的反例
  await page.evaluate(({ x1, y1, x2, y2 }) => {
    const base = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }
    const start = document.elementFromPoint(x1, y1) ?? document.body
    start.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: x1, clientY: y1, button: 0, buttons: 1 }))
    const end = document.elementFromPoint(x2, y2) ?? document.body
    end.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: x2, clientY: y2, button: 0, buttons: 0 }))
  }, { x1: box.x + 300, y1: box.y + 200, x2: box.x + 380, y2: box.y + 300 })
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2, { timeout: 10_000 })
})

test('轨迹不穿过括号但选择矩形覆盖时仍选中', async () => {
  const { page } = await launchApp()
  await drawBracket(page)
  await beginSelect(page)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  // 轨迹沿括号上方→右侧绕行，不进入括号区域；min/max 矩形仍覆盖括号
  await page.mouse.move(box.x + 280, box.y + 190)
  await page.mouse.down()
  await page.mouse.move(box.x + 400, box.y + 190, { steps: 4 })
  await page.mouse.move(box.x + 400, box.y + 320, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2, { timeout: 10_000 })
})

test('旋转 45° 后轨迹不穿过括号仍按矩形选中', async () => {
  const { page } = await launchApp()
  await drawBracket(page)
  await rightClickBracket(page)
  await page.locator('.context-menu').getByRole('menuitem', { name: '自定义角度…' }).click()
  await page.getByTestId('bracket-angle-input').fill('45')
  await page.getByTestId('bracket-angle-apply').click()
  await expect.poll(() => bracketTransform(page)).toContain('rotate(45')
  await beginSelect(page)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await page.mouse.move(box.x + 280, box.y + 180)
  await page.mouse.down()
  await page.mouse.move(box.x + 410, box.y + 180, { steps: 4 })
  await page.mouse.move(box.x + 410, box.y + 330, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2, { timeout: 10_000 })
})

const canvasBox = async (page: import('@playwright/test').Page) => {
  const box = await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox()
  if (!box) throw new Error('画布不可见')
  return box
}

const drawBracketAt = async (
  page: import('@playwright/test').Page,
  kind: 'square' | 'round' | 'curly',
  from: { x: number; y: number },
  to: { x: number; y: number },
) => {
  const box = await canvasBox(page)
  await chooseBracketTool(page, kind)
  await page.mouse.move(box.x + from.x, box.y + from.y)
  await page.mouse.down()
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 5 })
  await page.mouse.up()
}

const bracketTransforms = (page: import('@playwright/test').Page) => page.locator('[data-bracket-id]').evaluateAll((nodes) => nodes.map((node) => node.querySelector('.bracket-path')?.getAttribute('transform') ?? ''))

const rotateDegrees = (transform: string): number => {
  const match = /rotate\(([-\d.]+)/.exec(transform)
  return match ? Number(match[1]) : 0
}

/** 选择工具下点中括号左臂中点，选中后应出现旋转手柄。 */
const selectFirstBracket = async (page: import('@playwright/test').Page) => {
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'select:rectangle')
  await page.waitForTimeout(200)
  const point = await page.locator('[data-bracket-id] path[stroke="transparent"]').first().evaluate((element) => {
    const path = element as SVGPathElement
    const middle = path.getPointAtLength(path.getTotalLength() / 2)
    const matrix = path.getScreenCTM()
    if (!matrix) throw new Error('括号不可见')
    const screen = new DOMPoint(middle.x, middle.y).matrixTransform(matrix)
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.click(point.x, point.y)
  await expect(page.locator('[data-bracket-handle]')).toHaveCount(1)
}

/** 按住旋转手柄，沿以括号中心为圆心的圆周拖动 degrees 度；调用方负责 mouse.up。 */
const beginRotateByHandle = async (page: import('@playwright/test').Page, center: { x: number; y: number }, degrees: number) => {
  const box = await page.locator('[data-bracket-handle] circle').first().boundingBox()
  if (!box) throw new Error('旋转手柄不可见')
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const radius = Math.hypot(start.x - center.x, start.y - center.y)
  const startAngle = Math.atan2(start.y - center.y, start.x - center.x)
  const targetAngle = startAngle + degrees * Math.PI / 180
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(center.x + radius * Math.cos(targetAngle), center.y + radius * Math.sin(targetAngle), { steps: 10 })
}

const fileCommand = async (page: import('@playwright/test').Page, name: RegExp) => {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

test('三种括号落笔前不跟随鼠标，拖画中保留预览，松开各得一个成品', async () => {
  const { page } = await launchApp()
  const box = await canvasBox(page)
  const kinds = ['square', 'round', 'curly'] as const
  for (const [index, kind] of kinds.entries()) {
    const start = { x: 260 + index * 100, y: 180 + index * 20 }
    await chooseBracketTool(page, kind)
    await page.mouse.move(box.x + start.x, box.y + start.y)
    await page.mouse.move(box.x + start.x + 40, box.y + start.y + 30, { steps: 4 })
    await expect(page.locator('.bracket-ghost'), `${kind} 落笔前出现跟随括号`).toHaveCount(0)
    await expect(page.locator('.bracket-path'), `${kind} 落笔前出现预览`).toHaveCount(index * 2)
    await page.mouse.down()
    await page.mouse.move(box.x + start.x + 70, box.y + start.y + 110, { steps: 4 })
    await expect(page.locator('.bracket-path'), `${kind} 拖画中没有预览`).toHaveCount(index * 2 + 2)
    await page.mouse.up()
    await expect(page.locator('[data-bracket-id]'), `${kind} 松开后没有得到一个成品`).toHaveCount(index + 1)
    await expect(page.locator('.bracket-path')).toHaveCount((index + 1) * 2)
  }
})

test('旋转手柄直接拖转，只改目标括号，撤销一步回原角度，重做恢复', async () => {
  const { page } = await launchApp()
  await drawBracketAt(page, 'square', { x: 300, y: 200 }, { x: 380, y: 300 })
  await drawBracketAt(page, 'round', { x: 560, y: 340 }, { x: 620, y: 420 })
  await selectFirstBracket(page)
  const box = await canvasBox(page)
  const center = { x: box.x + 340, y: box.y + 250 }
  const before = await bracketTransforms(page)
  expect(rotateDegrees(before[0])).toBe(0)

  await beginRotateByHandle(page, center, 45)
  await page.mouse.up()
  const rotated = await bracketTransforms(page)
  expect(rotateDegrees(rotated[0])).toBeGreaterThan(43)
  expect(rotateDegrees(rotated[0])).toBeLessThan(47)
  // 只转目标：另一个括号的 transform 不变；目标只多了 rotate，中心/尺寸的 translate+scale 前缀不变。
  expect(rotated[1]).toBe(before[1])
  expect(rotated[0].split(' rotate(')[0]).toBe(before[0])

  await page.keyboard.press('Control+z')
  await expect.poll(async () => rotateDegrees((await bracketTransforms(page))[0])).toBe(0)
  await page.keyboard.press('Control+y')
  await expect.poll(async () => rotateDegrees((await bracketTransforms(page))[0])).toBeGreaterThan(43)
})

test('拖动中按 Esc 取消旋转，角度与修改标记不变', async () => {
  const { page } = await launchApp()
  await drawBracketAt(page, 'curly', { x: 320, y: 220 }, { x: 400, y: 320 })
  await selectFirstBracket(page)
  const box = await canvasBox(page)
  const center = { x: box.x + 360, y: box.y + 270 }
  const before = await bracketTransforms(page)
  const stateBefore = await page.getByTestId('document-state').innerText()

  await beginRotateByHandle(page, center, 25)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(async () => bracketTransforms(page)).toEqual(before)
  expect(await page.getByTestId('document-state').innerText()).toBe(stateBefore)
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
})

test('拖动中切标签会取消，切回后角度和修改标记不变', async () => {
  const { page } = await launchApp()
  await page.getByTestId('new-document-tab').click()
  await expect(page.getByRole('tab')).toHaveCount(2)
  await drawBracketAt(page, 'square', { x: 300, y: 200 }, { x: 380, y: 300 })
  await selectFirstBracket(page)
  const box = await canvasBox(page)
  const center = { x: box.x + 340, y: box.y + 250 }
  const before = await bracketTransforms(page)
  const stateBefore = await page.getByTestId('document-state').innerText()

  await beginRotateByHandle(page, center, 30)
  // 指针捕获在括号层上，真实鼠标点不到标签按钮；用标签名按钮的 click 触发正常的切标签路径。
  await page.locator('.document-tab-name').first().evaluate((element) => (element as HTMLElement).click())
  await expect(page.locator('.document-tab').first()).toHaveClass(/active/)
  await page.waitForTimeout(300)
  await page.mouse.up()
  await page.locator('.document-tab-name').nth(1).click()
  await expect.poll(async () => bracketTransforms(page)).toEqual(before)
  expect(await page.getByTestId('document-state').innerText()).toBe(stateBefore)
})

test('放大画布后旋转手柄仍按屏幕角度拖转', async () => {
  const { page } = await launchApp()
  await page.keyboard.press('Control+=')
  await page.keyboard.press('Control+=')
  await page.waitForTimeout(300)
  await drawBracketAt(page, 'square', { x: 300, y: 220 }, { x: 380, y: 310 })
  await selectFirstBracket(page)
  const box = await canvasBox(page)
  const center = { x: box.x + 340, y: box.y + 265 }
  await beginRotateByHandle(page, center, 30)
  await page.mouse.up()
  await expect.poll(async () => rotateDegrees((await bracketTransforms(page))[0])).toBeGreaterThan(28)
  expect(rotateDegrees((await bracketTransforms(page))[0])).toBeLessThan(32)
})

test('拖转到非直角后保存重开，框选和橡皮仍按新轮廓命中', async () => {
  const { app, page } = await launchApp()
  await drawBracketAt(page, 'square', { x: 300, y: 200 }, { x: 380, y: 300 })
  await selectFirstBracket(page)
  const box = await canvasBox(page)
  const center = { x: box.x + 340, y: box.y + 250 }
  await beginRotateByHandle(page, center, 30)
  await page.mouse.up()
  await expect.poll(async () => rotateDegrees((await bracketTransforms(page))[0])).toBeGreaterThan(28)

  const target = path.resolve('test-results', 'bracket-drag-rotate.mold')
  const download = app ? undefined : page.waitForEvent('download')
  if (app) await mockSaveDialog(app, target, 'mold')
  await saveThroughToolbar(page)
  let saved = target
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[name="filename"]').fill('bracket-drag-rotate.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    saved = (await (await download!).path())!
  }
  await expect(page).toHaveTitle('bracket-drag-rotate.mold - 分子设计（MolDesign）')
  const savedBytes = await readFile(saved)
  const graphics = JSON.parse(strFromU8(unzipSync(savedBytes)['graphics.json'])) as { brackets: Array<{ angle?: number }> }
  expect(graphics.brackets).toHaveLength(1)
  expect(Math.abs((graphics.brackets[0].angle ?? 0) - 30)).toBeLessThan(2)

  // 关闭已保存的标签后重开同一文件，确认角度从磁盘恢复。
  await page.locator('.document-tab.active .document-tab-close').click()
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, target)
  }
  const chooser = app ? undefined : page.waitForEvent('filechooser')
  await fileCommand(page, /^打开/)
  if (chooser) await (await chooser).setFiles({ name: 'bracket-drag-rotate.mold', mimeType: 'application/octet-stream', buffer: savedBytes })
  await expect(page).toHaveTitle('bracket-drag-rotate.mold - 分子设计（MolDesign）')
  await expect.poll(async () => rotateDegrees((await bracketTransforms(page))[0])).toBeGreaterThan(28)

  await beginSelect(page)
  const reopened = await canvasBox(page)
  await page.mouse.move(reopened.x + 250, reopened.y + 150)
  await page.mouse.down()
  await page.mouse.move(reopened.x + 440, reopened.y + 360, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2, { timeout: 10_000 })

  await page.locator('.left-tool-panel').getByTestId('mold-erase').click()
  await page.mouse.move(reopened.x + 240, reopened.y + 250)
  await page.mouse.down()
  await page.mouse.move(reopened.x + 450, reopened.y + 250, { steps: 10 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toHaveCount(0)
})

test('旋转手柄越过相邻括号时不改选邻括号，Delete 只删目标', async () => {
  const { page } = await launchApp()
  await drawBracketAt(page, 'square', { x: 300, y: 200 }, { x: 380, y: 300 })
  await drawBracketAt(page, 'round', { x: 401, y: 200 }, { x: 471, y: 300 })
  const ids = await page.locator('[data-bracket-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-bracket-id') ?? ''))
  expect(ids).toHaveLength(2)
  const [idA, idB] = ids
  expect(idA).not.toBe(idB)

  await selectFirstBracket(page)
  await expect(page.locator('[data-bracket-handle]')).toHaveAttribute('data-bracket-handle', idA)
  const box = await canvasBox(page)
  const before = await bracketTransforms(page)

  const knob = await page.locator('[data-bracket-handle] circle').first().boundingBox()
  if (!knob) throw new Error('旋转手柄不可见')
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2)
  await page.mouse.down()
  // 拖到 B 的中心附近：相对 A 中心正好顺时针 90°，松手落在 B 的范围内。
  await page.mouse.move(box.x + 430, box.y + 250, { steps: 10 })
  await page.mouse.up()

  const rotated = await bracketTransforms(page)
  expect(rotateDegrees(rotated[0])).toBeGreaterThan(89)
  expect(rotateDegrees(rotated[0])).toBeLessThan(91)
  // B 的 ID、位置、尺寸、角度都不变；选中与手柄仍属于 A。
  expect(rotated[1]).toBe(before[1])
  await expect(page.locator(`[data-bracket-id="${idB}"] [data-bracket-selected="true"]`)).toHaveCount(0)
  await expect(page.locator(`[data-bracket-id="${idA}"] [data-bracket-selected="true"]`)).toHaveCount(2)
  await expect(page.locator('[data-bracket-handle]')).toHaveAttribute('data-bracket-handle', idA)

  await page.keyboard.press('Delete')
  await expect(page.locator(`[data-bracket-id="${idA}"]`)).toHaveCount(0)
  await expect(page.locator(`[data-bracket-id="${idB}"]`)).toHaveCount(1)
  expect(await bracketTransforms(page)).toEqual([before[1]])

  // 撤销一次：旋转后的 A 回来；再撤销一次：A 回到原角度。
  await page.keyboard.press('Control+z')
  await expect(page.locator(`[data-bracket-id="${idA}"]`)).toHaveCount(1)
  await expect.poll(async () => rotateDegrees((await bracketTransforms(page))[0])).toBeGreaterThan(89)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => bracketTransforms(page)).toEqual(before)
})

test('拖转经过邻括号后按 Esc 取消，邻括号不被选中且仍可框选', async () => {
  const { page } = await launchApp()
  await drawBracketAt(page, 'square', { x: 300, y: 200 }, { x: 380, y: 300 })
  await drawBracketAt(page, 'round', { x: 401, y: 200 }, { x: 471, y: 300 })
  const ids = await page.locator('[data-bracket-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-bracket-id') ?? ''))
  const [, idB] = ids

  await selectFirstBracket(page)
  const box = await canvasBox(page)
  const before = await bracketTransforms(page)
  const knob = await page.locator('[data-bracket-handle] circle').first().boundingBox()
  if (!knob) throw new Error('旋转手柄不可见')
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 430, box.y + 250, { steps: 8 })
  await page.keyboard.press('Escape')
  await page.mouse.up()

  await expect.poll(async () => bracketTransforms(page)).toEqual(before)
  await expect(page.locator(`[data-bracket-id="${idB}"] [data-bracket-selected="true"]`)).toHaveCount(0)

  // 取消手势后，从画布空白开始的普通框选仍然有效。
  await beginSelect(page)
  await page.mouse.move(box.x + 390, box.y + 180)
  await page.mouse.down()
  await page.mouse.move(box.x + 490, box.y + 320, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator(`[data-bracket-id="${idB}"] [data-bracket-selected="true"]`)).toHaveCount(2)
  await expect(page.locator('[data-bracket-handle]')).toHaveAttribute('data-bracket-handle', idB)
})
