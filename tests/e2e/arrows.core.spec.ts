import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor } from './helpers'
import { arrowKinds } from '../../packages/core/src/services/canvas/arrowKinds'

test.afterEach(closeApps)

const drawArrow = async (page: Page, y: number) => {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await page.mouse.move(box.x + 320, box.y + y)
  await page.mouse.down()
  await page.mouse.move(box.x + 480, box.y + y, { steps: 6 })
  await page.mouse.up()
}

const lastMode = async (page: Page) => page.evaluate(() => {
  const arrows = [...window.ketcher!.editor.struct().rxnArrows.values()]
  return arrows.length > 0 ? (arrows[arrows.length - 1] as unknown as { mode?: string }).mode ?? 'open-angle' : null
})

const arrowModes = async (page: Page) => page.evaluate(() =>
  [...window.ketcher!.editor.struct().rxnArrows.values()].map((arrow) =>
    (arrow as unknown as { mode?: string }).mode ?? 'open-angle',
  ),
)

const arrowBarBounds = async (page: Page, mode: string) =>
  page.getByTestId(`arrow-kind-${mode}`).locator('svg').evaluate((svg) => {
    const data = svg.querySelector('path')?.getAttribute('d')
    const subpaths = data?.match(/[Mm][^Mm]+/g) ?? []
    if (subpaths.length !== 2) throw new Error(`${mode} 应包含上下两个子路径，实际为 ${subpaths.length}`)
    const [upper, lower] = subpaths.map((subpath) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('d', subpath)
      svg.appendChild(path)
      const box = path.getBBox()
      path.remove()
      return { left: box.x, right: box.x + box.width }
    })
    return { upper, lower }
  })

const fileMenu = async (page: Page, name: RegExp) => {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

test('全新启动主按钮显示实心三角，首次落笔也是实心三角', async () => {
  const { page } = await launchApp()
  const main = page.getByTestId('mold-reaction-arrow-open-angle')
  await expect(main).toBeVisible()
  await main.screenshot({ path: test.info().outputPath('initial-arrow-main.png') })
  await main.click()
  await drawArrow(page, 260)
  await expect.poll(() => lastMode(page)).toBe('filled-triangle')
})

test('面板只显示图形，实心弯箭头图标与连续两笔都弯曲', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  const panel = page.getByTestId('arrow-kind-popover')
  await expect(panel).toBeVisible()
  const options = panel.locator('.arrow-kind-grid').getByRole('button')
  await expect(options).toHaveCount(18)
  for (let index = 0; index < 18; index += 1) {
    await expect(options.nth(index).locator('svg')).toBeVisible()
    await expect(options.nth(index).locator('span')).toHaveClass('sr-only')
  }
  const openHalf = page.getByTestId('arrow-kind-unbalanced-equilibrium-open-half-angle')
  const openHalfPath = await openHalf.locator('path').first().getAttribute('d')
  const balancedBounds = await arrowBarBounds(page, 'equilibrium-open-angle')
  const openHalfBounds = await arrowBarBounds(page, 'unbalanced-equilibrium-open-half-angle')
  console.log(`平衡与不平衡开放箭头菜单图标边界：${JSON.stringify({ balancedBounds, openHalfBounds })}`)
  expect(Math.abs(balancedBounds.lower.left - balancedBounds.upper.left)).toBeLessThanOrEqual(0.02)
  expect(Math.abs(balancedBounds.lower.right - balancedBounds.upper.right)).toBeLessThanOrEqual(0.02)
  expect(openHalfBounds.lower.left).toBeGreaterThan(openHalfBounds.upper.left)
  expect(openHalfBounds.lower.right).toBeLessThan(openHalfBounds.upper.right)
  const filledHalfPath = await page.getByTestId('arrow-kind-unbalanced-equilibrium-filled-half-bow').locator('path').first().getAttribute('d')
  expect(openHalfPath).not.toBe(filledHalfPath)
  await openHalf.screenshot({ path: test.info().outputPath('unbalanced-open-half-angle-icon.png') })
  await page.getByTestId('arrow-kind-unbalanced-equilibrium-filled-half-bow').screenshot({ path: test.info().outputPath('unbalanced-filled-half-bow-icon.png') })

  const bow = page.getByTestId('arrow-kind-filled-bow')
  const bowIconPath = await bow.locator('path').first().getAttribute('d')
  expect(bowIconPath).not.toBe(openHalfPath)
  await bow.screenshot({ path: test.info().outputPath('filled-bow-tail-icon.png') })
  await bow.click()
  await drawArrow(page, 200)
  await expect.poll(() => lastMode(page)).toBe('filled-bow')
  const bowPaths = await page.locator('[data-testid="rxn-arrow"][data-arrowtype="filled-bow-arrow"]').evaluateAll((paths) =>
    paths.map((path) => path.getAttribute('d')).filter((data): data is string => Boolean(data && /L/.test(data))),
  )
  expect(bowPaths.length).toBeGreaterThan(0)
  expect(bowPaths.every((data) => !data.includes('A'))).toBe(true)

  await page.getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  const curved = page.getByTestId('arrow-kind-elliptical-arc-arrow-filled-bow')
  await curved.screenshot({ path: test.info().outputPath('filled-bow-icon.png') })
  await curved.click()
  await drawArrow(page, 260)
  await expect.poll(() => lastMode(page)).toBe('elliptical-arc-arrow-filled-bow')
  await drawArrow(page, 360)
  await expect.poll(() => lastMode(page)).toBe('elliptical-arc-arrow-filled-bow')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(3)
  expect(await arrowModes(page)).toEqual(['filled-bow', 'elliptical-arc-arrow-filled-bow', 'elliptical-arc-arrow-filled-bow'])
  const curves = await page.locator('[data-testid="rxn-arrow"][data-arrowtype="elliptical-arc-arrow-filled-bow-arrow"]').evaluateAll((paths) =>
    paths.map((path) => path.getAttribute('d')).filter((data) => data && data.includes('A')),
  )
  expect(curves.length).toBeGreaterThan(0)
  await page.locator('[data-ketcher-editor]:visible').screenshot({ path: test.info().outputPath('filled-bow-canvas.png') })
})

test('18 种箭头逐一选择并落盘为对应 mode', async () => {
  test.setTimeout(240_000)
  const { page } = await launchApp()
  for (const kind of arrowKinds) {
    // 每种类型都在空画布上单独绘制，避免叠加在同一位置被上游当作移动既有箭头
    await page.evaluate(() => window.ketcher!.setMolecule(''))
    await page.getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
    await expect(page.getByTestId('arrow-kind-popover')).toBeVisible()
    await page.getByTestId(`arrow-kind-${kind.mode}`).click()
    await expect(page.getByTestId('arrow-kind-popover')).toHaveCount(0)
    await drawArrow(page, 300)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(1)
    await expect.poll(() => lastMode(page)).toBe(kind.mode)
  }
})

test('不重开面板继续绘制仍沿用上次类型', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  await page.getByTestId('arrow-kind-equilibrium-open-angle').click()
  await drawArrow(page, 200)
  await expect.poll(() => lastMode(page)).toBe('equilibrium-open-angle')
  await drawArrow(page, 320)
  await expect.poll(() => lastMode(page)).toBe('equilibrium-open-angle')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(2)
})

test('改选逆合成后类型随之改变', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  await page.getByTestId('arrow-kind-retrosynthetic').click()
  await drawArrow(page, 220)
  await expect.poll(() => lastMode(page)).toBe('retrosynthetic')
})

test('箭头 mode 写入 .mold 并在保存重开后保持', async () => {
  const { app, page } = await launchApp()
  await page.getByTestId('mold-reaction-arrow-open-angle').click({ delay: 550 })
  await page.getByTestId('arrow-kind-retrosynthetic').click()
  await drawArrow(page, 300)
  await expect.poll(() => lastMode(page)).toBe('retrosynthetic')

  const target = path.resolve('test-results', 'arrow-mode.mold')
  if (app) await mockSaveDialog(app, target, 'mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('arrow-mode.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(target)
  }
  await expect(page).toHaveTitle('arrow-mode.mold - 分子设计（MolDesign）')
  const files = unzipSync(await readFile(target))
  expect(strFromU8(files['content.ket'])).toContain('"mode": "retrosynthetic"')

  await page.locator('.document-tab.active .document-tab-close').click()
  if (app) {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, target)
  }
  const choosing = app ? undefined : page.waitForEvent('filechooser')
  await fileMenu(page, /^打开/)
  if (choosing) await (await choosing).setFiles(target)
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  await expect.poll(() => lastMode(page)).toBe('retrosynthetic')
})
