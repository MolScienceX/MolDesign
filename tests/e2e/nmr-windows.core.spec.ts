import { nmrContent } from './helpers'
import { expect, test, type Page } from '@playwright/test'
import {
  closeApps,
  closeNmrSurface,
  controlNativeNmrWindow,
  isNativeNmrSurface,
  launchApp,
  nativeNmrWindowId,
  nativeNmrWindowSnapshots,
  openNmr,
  setNativeNmrBounds,
} from './helpers'

test.afterEach(closeApps)

const windows = (page: Page) => page.locator('[data-nmr-window-id]')

/** 桌面壳的独立结果窗数量；工作区内窗口返回 null。 */
async function nativeCount(main: Page, surface: Page): Promise<number | null> {
  return isNativeNmrSurface(main, surface) ? (await nativeNmrWindowSnapshots(main)).length : null
}

test('可同时打开 ¹H 与 ¹³C 两个非模态窗口', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const proton = await openNmr(page, '1H')
  await expect(proton.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  const carbon = await openNmr(page, '13C')
  if (isNativeNmrSurface(page, carbon)) {
    // B7-09B：桌面壳为两扇独立只读结果窗，主窗不再有工作区内窗口。
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(2)
    expect(await page.locator('[data-nmr-window-id]').count()).toBe(0)
    await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
    await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
    return
  }
  await expect(windows(page)).toHaveCount(2)
  // 首窗保留 legacy testid，第二窗改用窗口 id，避免 strict mode 重名
  await expect(page.getByTestId('nmr-modal')).toHaveCount(1)
  await expect(nmrContent(page.getByTestId('nmr-modal')).locator('.nmr-shift-label').first()).toBeVisible({ timeout: 60_000 })
  await expect(nmrContent(page.getByTestId('nmr-modal')).locator('.nmr-shift-label')).not.toHaveCount(0)
})

test('关闭首窗不影响第二窗，Esc 只关最上层', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const proton = await openNmr(page, '1H')
  await expect(proton.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  const carbon = await openNmr(page, '13C')
  if (isNativeNmrSurface(page, carbon)) {
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(2)
    await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
    await expect(proton.getByRole('button', { name: '关闭 NMR 预测' })).toHaveCount(0)
    await closeNmrSurface(page, proton)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(1)
    await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
    await carbon.bringToFront()
    await carbon.keyboard.press('Escape').catch(() => undefined)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(0)
    return
  }
  await expect(windows(page)).toHaveCount(2)
  await page.getByTestId('nmr-modal').getByRole('button', { name: '关闭 NMR 预测' }).click()
  await expect(windows(page)).toHaveCount(1)
  // 剩余窗口变成 index 0，继续沿用 legacy testid，保证旧用例/无障碍文案不失效
  await expect(page.getByTestId('nmr-modal')).toHaveCount(1)
  // 等剩余窗口完成渲染（加载态与结果态监听器不同），再验证 Esc
  await expect(nmrContent(page.locator('[data-nmr-window-id]')).locator('.nmr-shift-label')).not.toHaveCount(0, { timeout: 60_000 })
  await page.locator('[data-nmr-window-id] .nmr-titlebar').first().click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Escape')
  await expect(windows(page)).toHaveCount(0)
})

test('窗口用打开瞬间的结构快照，之后清空画布仍能出峰', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmr = await openNmr(page, '1H')
  await expect(nmr.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  await page.evaluate(() => window.ketcher!.setMolecule(''))
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  expect(await nmrContent(nmr).locator('.nmr-shift-label').evaluate((node) => node.childNodes[0]?.textContent)).toBe('7.36')
})

test('最小化只显示标题条，还原后结果与高亮不重算', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  if (isNativeNmrSurface(page, nmr)) {
    const id = (await nativeNmrWindowId(nmr))!
    expect((await controlNativeNmrWindow(page, id, 'minimize')).minimized).toBe(true)
    // 系统最小化不销毁渲染内容：还原后结果仍在，不发生重算。
    await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1)
    expect((await controlNativeNmrWindow(page, id, 'restore')).minimized).toBe(false)
    await nmrContent(nmr).locator('[data-nmr-signal="s0"] .nmr-atom-hit').first().hover()
    await expect(nmrContent(nmr).locator('[data-nmr-peak="s0"]')).toHaveClass(/active/)
    return
  }
  await page.getByTestId('nmr-minimize').click()
  await expect(page.locator('.nmr-window.minimized')).toHaveCount(1)
  await expect(nmrContent(page.getByTestId('nmr-modal')).locator('.nmr-shift-label')).toHaveCount(0)
  await page.getByTestId('nmr-minimize').click()
  await expect(page.locator('.nmr-window.minimized')).toHaveCount(0)
  await expect(nmrContent(page.getByTestId('nmr-modal')).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
})

test('最大化铺满工作区并可还原', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  if (isNativeNmrSurface(page, nmr)) {
    const id = (await nativeNmrWindowId(nmr))!
    expect((await controlNativeNmrWindow(page, id, 'maximize')).maximized).toBe(true)
    await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1)
    expect((await controlNativeNmrWindow(page, id, 'restore')).maximized).toBe(false)
    await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1)
    return
  }
  await page.getByTestId('nmr-maximize').click()
  await expect(page.locator('.nmr-window.maximized')).toHaveCount(1)
  await page.getByTestId('nmr-maximize').click()
  await expect(page.locator('.nmr-window.maximized')).toHaveCount(0)
})

test('首次窗口靠可用画布右侧，导出 Esc 先关菜单再关窗口', async () => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  if (!isNativeNmrSurface(page, nmr)) {
    const bounds = await page.evaluate(() => {
      const canvas = document.querySelector('.canvas-region')!.getBoundingClientRect()
      const result = document.querySelector('.nmr-window')!.getBoundingClientRect()
      return { canvasLeft: canvas.left, canvasRight: canvas.right, left: result.left, right: result.right }
    })
    expect(bounds.left).toBeGreaterThanOrEqual(bounds.canvasLeft)
    expect(bounds.right).toBeLessThanOrEqual(bounds.canvasRight)
  }
  await nmr.getByTestId('nmr-export-toggle').click()
  await expect(nmr.getByTestId('nmr-export-svg')).toBeVisible()
  await nmr.keyboard.press('Escape')
  await expect(nmr.getByTestId('nmr-export-svg')).toHaveCount(0)
  await expect(nmr.getByTestId('nmr-export-toggle')).toBeFocused()
  if (isNativeNmrSurface(page, nmr)) {
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(1)
    await nmr.keyboard.press('Escape').catch(() => undefined)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(0)
    return
  }
  await expect(windows(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(windows(page)).toHaveCount(0)
})

test('最小化后导出按钮禁用', async ({}, testInfo) => {
  test.setTimeout(180_000)
  test.skip(testInfo.project.name !== 'web-prod', '工作区内窗口的最小化语义；独立结果窗由系统最小化，导出按钮保持可用')
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60_000 })
  await page.getByTestId('nmr-minimize').click()
  await expect(page.locator('.nmr-window.minimized')).toHaveCount(1)
  await expect(page.getByTestId('nmr-export-toggle')).toBeDisabled()
  await expect(page.getByTestId('nmr-export-svg')).toHaveCount(0)
  await expect(page.getByTestId('nmr-export-png')).toHaveCount(0)
})

test('三窗并存，关闭首窗后其余 stable id 不变，点击哪窗 Esc 只关哪窗', async () => {
  test.setTimeout(240_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const first = await openNmr(page, '1H')
  const second = await openNmr(page, '13C')
  const third = await openNmr(page, '1H')
  if (isNativeNmrSurface(page, third)) {
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(3)
    const snapshots = await nativeNmrWindowSnapshots(page)
    const [firstId, secondId, thirdId] = snapshots.map(item => item.id)
    await expect(first.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
    await expect(first.getByRole('button', { name: '关闭 NMR 预测' })).toHaveCount(0)
    await closeNmrSurface(page, first)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(2)
    const remaining = (await nativeNmrWindowSnapshots(page)).map(item => item.id)
    expect(remaining).toContain(secondId)
    expect(remaining).toContain(thirdId)
    await second.bringToFront()
    await second.keyboard.press('Escape').catch(() => undefined)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(1)
    expect((await nativeNmrWindowSnapshots(page))[0].id).toBe(thirdId)
    expect(remaining).not.toContain(firstId)
    return
  }
  await expect(windows(page)).toHaveCount(3)
  const ids = await page.locator('[data-nmr-window-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-nmr-window-id')))
  const [firstId, secondId, thirdId] = ids
  await page.locator(`[data-nmr-window-id="${firstId}"]`).getByRole('button', { name: '关闭 NMR 预测' }).click()
  await expect(windows(page)).toHaveCount(2)
  const remaining = await page.locator('[data-nmr-window-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-nmr-window-id')))
  expect(remaining).toContain(secondId)
  expect(remaining).toContain(thirdId)
  await page.locator(`[data-nmr-window-id="${secondId}"] .nmr-titlebar`).click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Escape')
  await expect(windows(page)).toHaveCount(1)
  const last = await page.locator('[data-nmr-window-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-nmr-window-id')))
  expect(last).toEqual([thirdId])
})
