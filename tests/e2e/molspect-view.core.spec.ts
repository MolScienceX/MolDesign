import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { closeApps, launchApp, openNmr, triggerNmr } from './helpers'
import { referenceInputs, predictBoth } from '../fixtures/nmrReference'

test.afterEach(closeApps)

for (const fallback of [false, true]) {
  test('S01 script-only result, source and SVG ' + (fallback ? 'after native failure' : 'normal'), async ({}, info) => {
    test.skip(fallback && info.project.name !== 'electron-core', 'Native creation fault')
    test.setTimeout(180000)
    const { app, page } = await launchApp()
    const { ket, mol } = await page.evaluate(async value => {
      await window.ketcher!.setMolecule(value)
      window.ketcher!.editor.selection('all')
      return { ket: await window.ketcher!.getKet(), mol: await window.ketcher!.getMolfile('v2000') }
    }, referenceInputs[0].ket)
    const [expected] = await predictBoth(ket, mol)
    if (fallback && app) await app.evaluate(() => {
      (globalThis as unknown as { __nmrResultWindowProbe: { failNextCreate(): void } }).__nmrResultWindowProbe.failNextCreate()
    })
    const surface = fallback ? (await triggerNmr(page, '1H'), page) : await openNmr(page, '1H')
    expect(surface !== page).toBe(!!app && !fallback)
    const modal = surface.getByTestId('nmr-modal')
    await expect(modal.getByTestId('nmr-copy-peaks')).toBeVisible({ timeout: 60000 })
    const frame = modal.locator('iframe')
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    await expect(modal.locator('.nmr-result-view')).toHaveCount(0)
    const result = frame.contentFrame().locator('.nmr-result-view')
    await expect(result).toBeVisible()
    expect(await result.evaluate(() => {
      try { void parent.document; return 'leaked parent' } catch { /* expected opaque origin */ }
      return [self.origin, 'desktopApi' in self, 'nmrResultApi' in self, 'ketcher' in self]
    })).toEqual(['null', false, false, false])
    const shifts = expected.groups.map(group => group.ppm?.toFixed(2) ?? '—')
    expect(await result.locator('.nmr-shift-label').evaluateAll(nodes => nodes.map(n => n.firstChild?.textContent))).toEqual(shifts)
    // S01 in the original 240px structure panel. Allow for subpixel rounding.
    const layout = await result.evaluate(root => {
      const footer = root.querySelector('.nmr-footer')!
      const label = [...root.querySelectorAll('.nmr-shift-label')].find(n => n.firstChild?.textContent === '7.35')!
      const box = label.getBoundingClientRect()
      const panel = root.querySelector('.nmr-structure')!.getBoundingClientRect()
      return { label: getComputedStyle(label).fontFamily, footer: getComputedStyle(footer).fontFamily,
        color: getComputedStyle(footer).color, top: box.top - panel.top, left: box.left - panel.left - panel.width / 2 }
    })
    expect(layout.label).toContain('Segoe UI')
    expect(layout.footer).toBe(layout.label)
    expect(layout.color).toBe('rgb(76, 81, 87)')
    expect(Math.abs(layout.top - 168.6)).toBeLessThan(1)
    expect(Math.abs(layout.left + 96)).toBeLessThan(1)
    await expect(result.locator('.nmr-footer')).not.toHaveAttribute('title')
    const source = JSON.parse((await result.locator('.nmr-footer').getAttribute('data-source'))!)
    expect(source.packageId).toBe('org.moldesign.molspect-nmr-offline')
    expect(source.library.sha256).toBe('0baa518705eca10385b3e1dad1ac59012adb90408a7f30822503de6db0bebfd3')
    expect(source.unit).toBe('ppm')
    expect(JSON.parse((await modal.getByTestId('nmr-copy-peaks').getAttribute('data-source'))!)).toEqual(source)
    const peak = result.locator('[data-nmr-peak-hit]').first()
    const id = await peak.getAttribute('data-nmr-peak-hit')
    await peak.hover()
    const group = result.locator('[data-nmr-signal="' + id + '"]').first()
    await expect(group).toHaveClass(/active/)
    await group.locator('circle').hover()
    await expect(result.locator('[data-nmr-peak="' + id + '"]')).toHaveClass(/active/)
    const file = info.outputPath('S01.svg')
    if (app) await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, file)
    const download = app ? null : surface.waitForEvent('download')
    await modal.getByTestId('nmr-export-toggle').click()
    await modal.getByTestId('nmr-export-svg').click()
    if (download) {
      await surface.getByRole('dialog', { name: '保存文件' }).getByRole('button', { name: '下载', exact: true }).click()
    }
    await expect(modal.getByTestId('nmr-export-message')).toContainText('已导出 SVG')
    if (download) await (await download).saveAs(file)
    const saved = await surface.evaluate(svg => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
      return { error: !!doc.querySelector('parsererror'), source: JSON.parse(doc.querySelector('metadata')!.textContent!),
        peaks: doc.querySelectorAll('[data-nmr-peak]').length }
    }, await readFile(file, 'utf8'))
    expect(saved).toEqual({ error: false, source, peaks: shifts.length })
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ket)
  })
}

test('failed page retains only an expiring result, never mounts the old view', async () => {
  const { page, app } = await launchApp()
  await page.evaluate(ket => window.ketcher!.setMolecule(ket), referenceInputs[0].ket)
  const before = await page.evaluate(() => window.ketcher!.getKet())
  if (app) {
    await app.evaluate(() => {
      (globalThis as unknown as { __nmrResultWindowProbe: { failNextCreate(): void } }).__nmrResultWindowProbe.failNextCreate()
    })
  }
  // Simulate a child that receives its verified page but never connects.
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc')!
    Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
      ...original, set(value: string) {
        if (this.title !== 'MolSpect-NMR-offline') return original.set!.call(this, value)
        Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', original)
        original.set!.call(this, '<body></body>')
      },
    })
  })
  await triggerNmr(page, '1H')
  const modal = page.getByTestId('nmr-modal')
  await expect(modal.getByRole('alert')).toContainText('结果界面不可用', { timeout: 60000 })
  await expect(modal.locator('iframe,.nmr-result-view')).toHaveCount(0)
  await expect(modal.getByTestId('nmr-copy-peaks')).toHaveCount(0)
  let calls = 0
  page.on('worker', () => { calls++ })
  await modal.getByRole('button', { name: '重新打开结果' }).click()
  await expect(modal.locator('iframe').contentFrame().locator('.nmr-footer')).toBeVisible({ timeout: 30000 })
  expect(calls).toBe(0)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
})

test('active language notification redraws the same snapshot without predicting again', async () => {
  const { page } = await launchApp()
  await page.evaluate(ket => window.ketcher!.setMolecule(ket), referenceInputs[0].ket)
  const surface = await openNmr(page, '1H')
  const modal = surface.getByTestId('nmr-modal')
  const view = modal.locator('iframe').contentFrame()
  const footer = view.locator('.nmr-footer')
  await expect(footer).toHaveAttribute('data-library', /^[a-f0-9]{64}$/, { timeout: 60000 })
  const snapshot = async () => ({
    window: await modal.getAttribute('data-nmr-window-id'),
    source: await footer.getAttribute('data-source'),
    shifts: await view.locator('.nmr-shift-label').evaluateAll(nodes => nodes.map(node => node.firstChild?.textContent)),
  })
  const before = await snapshot()
  let workers = 0
  surface.on('worker', () => { workers++ })
  for (const [language, button, title, spectrum] of [
    ['en', 'Copy peak table', '¹H NMR prediction', 'NMR predicted spectrum'],
    ['unknown', '复制峰表', '¹H NMR 预测', 'NMR 预测谱图'],
  ]) {
    // Simulate only the active-language notification, never change saved preferences.
    await surface.evaluate(value => { document.documentElement.lang = value }, language)
    await expect(modal.getByTestId('nmr-copy-peaks')).toHaveText(button)
    await expect(modal).toHaveAccessibleName(title)
    await expect(view.locator('.nmr-spectrum')).toHaveAttribute('aria-label', spectrum)
    expect(await snapshot()).toEqual(before)
  }
  expect(workers).toBe(0)
})

test('ibuprofen keeps the old structure alignment and license size', async ({}, info) => {
  test.skip(info.project.name === 'electron-core', 'Web 918 × 592 reference panel')
  test.setTimeout(120000)
  const { page } = await launchApp()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => window.ketcher!.setMolecule('CC(C)Cc1ccc(cc1)C(C)C(=O)O'))
  const surface = await openNmr(page, '1H')
  const view = surface.getByTestId('nmr-modal').locator('iframe').contentFrame()
  const result = view.locator('.nmr-result-view')
  await expect(result.locator('.nmr-shift-label')).toHaveCount(10, { timeout: 60000 })
  await expect(result.locator('.nmr-structure')).not.toContainText('&1')
  await result.locator('.nmr-license-help').click()
  const geometry = await result.evaluate(root => {
    const origin = root.getBoundingClientRect()
    const first = root.querySelector('.nmr-shift-label')!.getBoundingClientRect()
    const popover = root.querySelector('.nmr-license-popover')!.getBoundingClientRect()
    return [origin.width, origin.height, first.left - origin.left, first.top - origin.top,
      popover.left - origin.left, popover.top - origin.top, popover.width, popover.height]
  })
  const expected = [918, 592, 271.2, 142.2, 330, 190, 580, 360]
  geometry.forEach((value, index) => expect(Math.abs(value - expected[index]), String(geometry)).toBeLessThan(1))
})
