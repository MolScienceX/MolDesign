import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, expectStructure, launchApp, mockSaveDialog, closeTab } from './helpers'
import { canvasAtomFill } from './helpers/presentation'
import { sampleMold } from '../fixtures/pluginMold'

test.afterEach(closeApps)

const COORD_TOLERANCE = 0.01

interface RelativeAtom {
  label: string
  rx: number
  ry: number
}

interface RelativeBond {
  type: number
  a: RelativeAtom
  b: RelativeAtom
}

interface ColoredAtom {
  label: string
  rx: number
  ry: number
  fill: string
}

interface CanvasSnapshot {
  atoms: RelativeAtom[]
  bonds: RelativeBond[]
  rxnArrows: number
  texts: string[]
  bracketCount: number
  coloredAtoms: ColoredAtom[]
}

function compareAtomOrder(a: RelativeAtom, b: RelativeAtom): number {
  if (a.label !== b.label) return a.label.localeCompare(b.label)
  const dx = Math.round(a.rx * 100) - Math.round(b.rx * 100)
  if (dx !== 0) return dx
  return Math.round(a.ry * 100) - Math.round(b.ry * 100)
}

function compareBondOrder(a: RelativeBond, b: RelativeBond): number {
  if (a.type !== b.type) return a.type - b.type
  const first = compareAtomOrder(a.a, b.a)
  if (first !== 0) return first
  return compareAtomOrder(a.b, b.b)
}

async function captureCanvasState(page: Page): Promise<CanvasSnapshot> {
  const raw = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const atomEntries = [...struct.atoms.entries()].map(([id, atom]) => ({
      id,
      label: atom.label,
      x: atom.pp.x,
      y: atom.pp.y,
    }))
    const cx = atomEntries.length > 0 ? atomEntries.reduce((sum, a) => sum + a.x, 0) / atomEntries.length : 0
    const cy = atomEntries.length > 0 ? atomEntries.reduce((sum, a) => sum + a.y, 0) / atomEntries.length : 0
    const byId = new Map<number, { label: string; rx: number; ry: number }>()
    const atoms = atomEntries.map((a) => {
      const rel = { label: a.label, rx: a.x - cx, ry: a.y - cy }
      byId.set(a.id, rel)
      return rel
    })
    const bonds = [...struct.bonds.values()].map((bond) => {
      const a = byId.get(bond.begin)!
      const b = byId.get(bond.end)!
      return { type: bond.type, a, b }
    })
    const extractText = (rawContent: string): string => {
      try {
        const parsed = JSON.parse(rawContent) as {
          blocks?: Array<{ text?: string }>
          root?: { children?: Array<{ children?: Array<{ text?: string }> }> }
        }
        if (Array.isArray(parsed.blocks)) return parsed.blocks.map((block) => block.text ?? '').join('\n')
        if (Array.isArray(parsed.root?.children)) {
          return parsed.root.children
            .map((para) => (para.children ?? []).map((child) => child.text ?? '').join(''))
            .join('\n')
        }
      } catch {
        // 非 JSON 时直接保留原文
      }
      return rawContent
    }
    const texts = [...struct.texts.values()].map((text) => extractText(String(text.content ?? ''))).sort()
    const bracketCount = document.querySelectorAll('.mold-bracket-layer [data-bracket-id]').length
    const coloredAtoms: Array<{ label: string; rx: number; ry: number; fill: string }> = []
    for (const entry of atomEntries) {
      const el = document.querySelector<SVGElement>(`[data-ketcher-editor]:not([hidden]) [data-atom-id="${entry.id}"]`)
        ?? document.querySelector<SVGElement>(`[data-atom-id="${entry.id}"]`)
      const fill = el?.style.fill?.trim() || ''
      if (fill) {
        const rel = byId.get(entry.id)!
        coloredAtoms.push({ label: rel.label, rx: rel.rx, ry: rel.ry, fill })
      }
    }
    return {
      atoms,
      bonds,
      rxnArrows: struct.rxnArrows.size,
      texts,
      bracketCount,
      coloredAtoms,
    }
  })

  const atoms = [...raw.atoms].sort(compareAtomOrder)
  const bonds = raw.bonds.map((bond) => (
    compareAtomOrder(bond.a, bond.b) <= 0
      ? bond
      : { type: bond.type, a: bond.b, b: bond.a }
  )).sort(compareBondOrder)
  const coloredAtoms = [...raw.coloredAtoms].sort((a, b) => {
    const order = compareAtomOrder(a, b)
    return order !== 0 ? order : a.fill.localeCompare(b.fill)
  })
  return {
    atoms,
    bonds,
    rxnArrows: raw.rxnArrows,
    texts: raw.texts,
    bracketCount: raw.bracketCount,
    coloredAtoms,
  }
}

function expectSameAtom(actual: RelativeAtom, expected: RelativeAtom) {
  expect(actual.label).toBe(expected.label)
  expect(Math.abs(actual.rx - expected.rx)).toBeLessThanOrEqual(COORD_TOLERANCE)
  expect(Math.abs(actual.ry - expected.ry)).toBeLessThanOrEqual(COORD_TOLERANCE)
}

function expectSameSnapshot(actual: CanvasSnapshot, expected: CanvasSnapshot) {
  expect(actual.atoms).toHaveLength(expected.atoms.length)
  for (let i = 0; i < expected.atoms.length; i += 1) {
    expectSameAtom(actual.atoms[i], expected.atoms[i])
  }
  expect(actual.bonds).toHaveLength(expected.bonds.length)
  for (let i = 0; i < expected.bonds.length; i += 1) {
    expect(actual.bonds[i].type).toBe(expected.bonds[i].type)
    expectSameAtom(actual.bonds[i].a, expected.bonds[i].a)
    expectSameAtom(actual.bonds[i].b, expected.bonds[i].b)
  }
  expect(actual.rxnArrows).toBe(expected.rxnArrows)
  expect(actual.texts).toEqual(expected.texts)
  expect(actual.bracketCount).toBe(expected.bracketCount)
  expect(actual.coloredAtoms).toHaveLength(expected.coloredAtoms.length)
  for (let i = 0; i < expected.coloredAtoms.length; i += 1) {
    expectSameAtom(actual.coloredAtoms[i], expected.coloredAtoms[i])
    expect(actual.coloredAtoms[i].fill).toBe(expected.coloredAtoms[i].fill)
  }
}

async function fileCommand(page: Page, name: RegExp) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name }).click()
}

async function saveAsMold(app: ElectronApplication | undefined, page: Page, fileName: string, filePath: string) {
  const trigger = () => fileCommand(page, /^另存为/)
  const before = await page.title()
  if (app) {
    await mockSaveDialog(app, filePath, 'mold')
    await trigger()
    await expect.poll(() => readFile(filePath).then(() => true, () => false)).toBe(true)
  } else {
    const downloadEvent = page.waitForEvent('download')
    await trigger()
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill(fileName)
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloadEvent).saveAs(filePath)
  }
  // Web 只下载副本，标题和星号不变（F-090）。
  await expect(page).toHaveTitle(app ? `${fileName} - 分子设计（MolDesign）` : before)
}

async function closeActiveTabToBlank(page: Page) {
  await closeTab(page)
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
}

async function openFile(app: ElectronApplication | undefined, page: Page, filePath: string, expectedTitlePrefix: string) {
  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, filePath)
    await fileCommand(page, /^打开(?:\s|$)/)
  } else {
    const choosing = page.waitForEvent('filechooser')
    await fileCommand(page, /^打开(?:\s|$)/)
    await (await choosing).setFiles(filePath)
  }
  await expect(page).toHaveTitle(`${expectedTitlePrefix} - 分子设计（MolDesign）`, { timeout: 30_000 })
}

function extractMoldBrackets(bytes: Uint8Array): string[] {
  const files = unzipSync(bytes)
  if (!files['graphics.json']) return []
  const parsed = JSON.parse(strFromU8(files['graphics.json'])) as { brackets?: Array<{ kind?: string; shape?: string }> }
  return (parsed.brackets ?? []).map((b) => String(b.kind ?? b.shape ?? 'unknown')).sort()
}

function extractPluginMembers(bytes: Uint8Array): Record<string, string> {
  const files = unzipSync(bytes)
  const result: Record<string, string> = {}
  for (const [name, content] of Object.entries(files)) {
    if (name.startsWith('plugins/')) {
      result[name] = Buffer.from(content).toString('base64')
    }
  }
  return result
}

async function runTwoRoundtrips(
  app: ElectronApplication | undefined,
  page: Page,
  prefix: string,
  initial: CanvasSnapshot,
  verifyMold?: (bytes: Uint8Array, round: number) => void,
) {
  const round1Name = `${prefix}-round1.mold`
  const round1Path = test.info().outputPath(round1Name)
  await saveAsMold(app, page, round1Name, round1Path)
  const round1Bytes = await readFile(round1Path)
  verifyMold?.(round1Bytes, 1)

  await closeActiveTabToBlank(page)
  await openFile(app, page, round1Path, round1Name)
  await expectStructure(page, initial.atoms.length, initial.bonds.length)
  if (initial.coloredAtoms.length > 0) {
    await expect.poll(async () => (await captureCanvasState(page)).coloredAtoms.length).toBe(initial.coloredAtoms.length)
  }
  const afterRound1 = await captureCanvasState(page)
  expectSameSnapshot(afterRound1, initial)

  const round2Name = `${prefix}-round2.mold`
  const round2Path = test.info().outputPath(round2Name)
  await saveAsMold(app, page, round2Name, round2Path)
  const round2Bytes = await readFile(round2Path)
  verifyMold?.(round2Bytes, 2)
  expect(extractMoldBrackets(round2Bytes)).toEqual(extractMoldBrackets(round1Bytes))

  await closeActiveTabToBlank(page)
  await openFile(app, page, round2Path, round2Name)
  await expectStructure(page, initial.atoms.length, initial.bonds.length)
  if (initial.coloredAtoms.length > 0) {
    await expect.poll(async () => (await captureCanvasState(page)).coloredAtoms.length).toBe(initial.coloredAtoms.length)
  }
  const afterRound2 = await captureCanvasState(page)
  expectSameSnapshot(afterRound2, initial)
}

test('样本 M：legacy-ket.mold 两轮保存重开结构与外观不变', async () => {
  const { app, page } = await launchApp()
  const legacyPath = path.resolve('tests/fixtures/legacy-ket.mold')
  await openFile(app, page, legacyPath, 'legacy-ket.mold')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBeGreaterThan(0)
  const initial = await captureCanvasState(page)
  await runTwoRoundtrips(app, page, 'sample-m', initial)
})

test('样本 P：带插件数据的 .mold 两轮保存重开结构与插件成员不变', async () => {
  const { app, page } = await launchApp()
  const sourceBytes = sampleMold()
  const expectedPlugins = extractPluginMembers(sourceBytes)
  expect(Object.keys(expectedPlugins).length).toBeGreaterThan(0)
  const sourcePath = test.info().outputPath('sample-p-source.mold')
  await writeFile(sourcePath, sourceBytes)

  await openFile(app, page, sourcePath, 'sample-p-source.mold')
  await expectStructure(page, 2, 1)
  const initial = await captureCanvasState(page)
  await runTwoRoundtrips(app, page, 'sample-p', initial, (bytes) => {
    expect(extractPluginMembers(bytes)).toEqual(expectedPlugins)
  })
})

test('样本 A：乙醇 CCO 两轮保存重开结构不变', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  const initial = await captureCanvasState(page)
  await runTwoRoundtrips(app, page, 'sample-a', initial)
})

test('样本 R：反应 CCO>>CC=O 两轮保存重开结构与箭头不变', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO>>CC=O'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(1)
  const initial = await captureCanvasState(page)
  expect(initial.rxnArrows).toBe(1)
  await runTwoRoundtrips(app, page, 'sample-r', initial)
})

test('样本 T：含文字、括号与着色原子的文档两轮保存重开结构与外观不变', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)

  // 着色 O 原子（照 presentation-ids.core.spec.ts）
  const oxygenId = await page.evaluate(() => {
    const entry = [...window.ketcher!.editor.struct().atoms.entries()].find(([, atom]) => atom.label === 'O')
    if (!entry) throw new Error('未找到 O 原子')
    return entry[0]
  })
  await page.evaluate((id) => window.ketcher!.editor.selection({ atoms: [id] }), oxygenId)
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#1A73E8')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => canvasAtomFill(page, 'O')).toContain('rgb(26, 115, 232)')
  await page.evaluate(() => window.ketcher!.editor.selection(null))

  // 添加文字（照 formats.spec.ts）
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布不可见')
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.mouse.click(box.x + 220, box.y + 140)
  await page.getByTestId('inline-text-editor').fill('往返说明文字')
  await page.getByTestId('inline-text-editor').press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)

  // 添加方括号（照 brackets.core.spec.ts）
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(box.x + 300, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 380, box.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]').first()).toBeVisible()

  const initial = await captureCanvasState(page)
  expect(initial.texts).toEqual(['往返说明文字'])
  expect(initial.bracketCount).toBe(1)
  expect(initial.coloredAtoms).toHaveLength(1)
  await runTwoRoundtrips(app, page, 'sample-t', initial, (bytes) => {
    expect(extractMoldBrackets(bytes)).toEqual(['square'])
  })
})
