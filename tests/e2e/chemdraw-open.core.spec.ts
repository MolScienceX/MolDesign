import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, isBrowser, launchApp } from './helpers'
import { fileCommand, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

// Independent of MolDesign's export path. The oxygen is double-bonded in this sample.
const acetaldehyde = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML BondLength="14.4"><page id="1" BoundingBox="0 0 360 220">
<fragment id="2">
<n id="3" p="25.00 50.00"/><n id="4" p="37.47 42.80"/><n id="5" p="49.94 50.00" Element="8"/>
<b id="6" B="3" E="4"/><b id="7" B="4" E="5" Order="2"/>
</fragment></page></CDXML>`

const graph = (page: Page) => page.evaluate(() => {
  const { atoms, bonds } = window.ketcher!.editor.struct()
  return Array.from(bonds.values(), b =>
    [atoms.get(b.begin)!.label, atoms.get(b.end)!.label].sort().join('') + b.type).sort()
})

for (const ext of ['CDX', 'CDXML']) {
  const expected = ext === 'CDX' ? ['CC1', 'CO1'] : ['CC1', 'CO2']
  const sample = async (target: string) => {
    const bytes = ext === 'CDX' ? await readFile(path.resolve('tests/fixtures/ethanol.cdx')) : Buffer.from('\uFEFF' + acetaldehyde)
    await writeFile(target, bytes)
    return bytes
  }

  test(`直接打开 ChemDraw ${ext}、编辑与另存原生稿`, async ({}, info) => {
    test.setTimeout(120_000)
    const source = info.outputPath('分子 sample.' + ext)
    const original = await sample(source)
    const { app, page } = await launchApp()
    await openFile(page, app, source)
    await expect.poll(() => graph(page)).toEqual(expected)
    await page.screenshot({ path: info.outputPath('opened.png') })
    await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await expect.poll(() => graph(page)).toEqual([])
    await page.keyboard.press('Control+z')
    await expect.poll(() => graph(page)).toEqual(expected)
    const saved = info.outputPath('roundtrip.mold')
    await saveMold(page, app, saved, /^另存为/)
    await page.locator('.document-tab.active .document-tab-close').click()
    await openFile(page, app, saved)
    await expect.poll(() => graph(page)).toEqual(expected)
    expect(await readFile(source)).toEqual(original)
  })

  test(`Windows 启动参数直接打开 ChemDraw ${ext}`, async ({}, info) => {
    test.skip(isBrowser(), '启动文档参数仅在 Windows 桌面使用')
    const source = info.outputPath('启动 sample.' + ext)
    const original = await sample(source)
    const { page } = await launchApp({ startupFile: source })
    await expect(page).toHaveTitle(path.basename(source) + ' - 分子设计（MolDesign）', { timeout: 30_000 })
    await expect.poll(() => graph(page)).toEqual(expected)
    expect(await readFile(source)).toEqual(original)
  })
}

test('零字节 CDX 和伪装成 CDXML 的字符串不新增空稿或覆盖当前结构', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C=O'))
  await expect.poll(() => graph(page)).toEqual(['CO2'])
  const title = await page.title()
  for (const [file, contents] of [['empty.cdx', ''], ['invalid.cdxml', 'CCO']]) {
    const source = info.outputPath(file)
    await writeFile(source, contents)
    if (app) await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, source)
    const choosing = app ? undefined : page.waitForEvent('filechooser')
    await fileCommand(page, /^打开/)
    if (choosing) await (await choosing).setFiles(source)
    const error = page.getByTestId('toast')
    await expect(error).toContainText('打开文件失败：无法识别或解析该文件，当前文档未被修改。')
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect(page).toHaveTitle(title)
    expect(await graph(page)).toEqual(['CO2'])
    expect(await readFile(source, 'utf8')).toBe(contents)
    await error.getByRole('button').click()
    await expect(error).toBeHidden()
  }
})
