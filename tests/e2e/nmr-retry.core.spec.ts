import { nmrContent } from './helpers'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeApps, isBrowser, launchApp, openNmr, selectEnglishForNextLaunch, waitForTabEditor } from './helpers'

test.beforeEach(() => {
  test.skip(!isBrowser(), '只取证隔离 Web；Windows 独立窗与回退窗另列未验')
})

test.afterEach(closeApps)

type DrawingOptions = Record<string, number | string>

interface MoleculeSpec {
  name: string
  smiles: string
  options: DrawingOptions
}

// A 和 B 除分子外还带明显不同的绘图选项，供结构图与导出对照。
const ETHANOL: MoleculeSpec = {
  name: 'ethanol',
  smiles: 'CCO',
  options: {
    bondLength: 1.8,
    bondThickness: 6,
    bondThicknessUnit: 'px',
    fontsz: 22,
    fontszUnit: 'px',
  },
}

const PHENOL: MoleculeSpec = {
  name: 'phenol',
  smiles: 'c1ccccc1O',
  options: {
    bondLength: 1.2,
    bondThickness: 1.5,
    bondThicknessUnit: 'px',
    fontsz: 11,
    fontszUnit: 'px',
  },
}

const MUTATED_INPUT: MoleculeSpec = {
  name: 'acetic acid',
  smiles: 'CC(=O)O',
  options: {
    bondLength: 1.05,
    bondThickness: 3,
    bondThicknessUnit: 'px',
    fontsz: 16,
    fontszUnit: 'px',
  },
}

const EXPECTED = {
  '1H': {
    ethanolLabels: ['1.19', '3.67', '5.30'],
    ethanolAtoms: 9,
    phenolLabels: ['6.92', '7.32', '7.35', '9.13'],
    phenolAtoms: 13,
  },
  '13C': {
    ethanolLabels: ['18.1', '58.0'],
    ethanolAtoms: 3,
    phenolLabels: ['115.6', '120.9', '129.8', '156.1'],
    phenolAtoms: 7,
  },
} as const

const FAILED_HINT = {
  zh: '重试仍计算原来的分子。要算别的分子，请回到图稿重新发起预测。',
  en: 'Retry recalculates the original molecule. To predict a different molecule, return to the document and start a new prediction.',
} as const

const NO_STRUCTURE_HINT = {
  zh: '没有取到结构，请回到图稿选中分子后重新发起预测。',
  en: 'No structure was captured. Return to the document, select a molecule, and start a new prediction.',
} as const

interface PredictRecord {
  id: number
  nucleus: string
  structure: string
  atomCount: number
}

interface ProbeState {
  armed: boolean
  failRemaining?: number
  injected: number
  errorRequestId: number | null
  failedRequestIds: number[]
  requests: PredictRecord[]
  errorText: string
  holdNextResponse: boolean
  heldResponseIds: number[]
}

function artifactPath(fileName: string): string {
  const root = process.env.B09_04_EVIDENCE_DIR
  return root ? path.join(root, fileName) : test.info().outputPath(fileName)
}

async function saveArtifact(fileName: string, value: unknown): Promise<string> {
  const target = artifactPath(fileName)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, typeof value === 'string' ? value : JSON.stringify(value, null, 2), 'utf8')
  return target
}

/** 在真实页的 计算端口处只拦下第一条已武装的 predict，用同一请求 ID 回普通 error；其余原样转发。 */
async function installNmrProbe(page: Page, errorText: string): Promise<void> {
  await page.evaluate((tag) => {
    const state: ProbeState = {
      armed: false,
      injected: 0,
      errorRequestId: null,
      failedRequestIds: [],
      requests: [],
      errorText: tag,
      holdNextResponse: false,
      heldResponseIds: [],
    }
    ;(window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe = state
    const OriginalChannel = window.MessageChannel
    const wrapped = new Proxy(OriginalChannel, {
      construct(Target, args) {
        const channel = Reflect.construct(Target, args) as MessageChannel
        const worker = channel.port1
        const forward = worker.postMessage.bind(worker) as (...forwardArgs: unknown[]) => void
        const addListener = worker.addEventListener.bind(worker)
        const removeListener = worker.removeEventListener.bind(worker)
        const listeners = new Map<EventListenerOrEventListenerObject, EventListener>()
        const heldEvents: Record<string, unknown>[] = []
        let heldRequestId: number | null = null
        worker.addEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions,
        ) => {
          if (type !== 'message' || !listener) {
            addListener(type, listener as EventListenerOrEventListenerObject, options)
            return
          }
          if (listeners.has(listener)) return
          const wrappedListener: EventListener = (event) => {
            const message = event as MessageEvent
            const data = message.data as Record<string, unknown> | undefined
            const id = typeof data?.id === 'number' ? data.id : -1
            if (id === heldRequestId && (data?.prediction !== undefined || typeof data?.error === 'string')) {
              heldEvents.push(data as Record<string, unknown>)
              if (!state.heldResponseIds.includes(id)) state.heldResponseIds.push(id)
              return
            }
            if (typeof listener === 'function') listener.call(worker, message)
            else listener.handleEvent(message)
          }
          listeners.set(listener, wrappedListener)
          addListener('message', wrappedListener, options)
        }) as MessagePort['addEventListener']
        worker.removeEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | EventListenerOptions,
        ) => {
          if (type !== 'message' || !listener) {
            removeListener(type, listener as EventListenerOrEventListenerObject, options)
            return
          }
          const wrappedListener = listeners.get(listener)
          if (wrappedListener) {
            removeListener('message', wrappedListener as EventListener, options)
            listeners.delete(listener)
          } else {
            removeListener('message', listener as EventListener, options)
          }
        }) as MessagePort['removeEventListener']
        const releaseHeld = () => {
          const pending = heldEvents.splice(0)
          heldRequestId = null
          for (const data of pending) {
            for (const listener of listeners.values()) {
              listener.call(worker, new MessageEvent('message', { data }))
            }
          }
          return pending.length
        }
        worker.postMessage = ((message: unknown, transfer?: Transferable[] | StructuredSerializeOptions) => {
          const entry = message as { id?: number; kind?: string; nucleus?: string; structure?: string; target?: { mol: string } }
          if (entry?.kind === 'predict' && typeof entry.id === 'number') {
            const structure = String(entry.target?.mol ?? entry.structure ?? '')
            const lines = structure.split(/\r?\n/)
            const versionLine = lines.findIndex(line => line.includes('V2000'))
            const countsLine = versionLine >= 0 ? lines[versionLine] : lines[3]
            state.requests.push({
              id: entry.id,
              nucleus: String(entry.nucleus ?? ''),
              structure,
              atomCount: Number.parseInt(countsLine.slice(0, 3), 10),
            })
            if (state.holdNextResponse && heldRequestId === null) {
              ;(window as unknown as { __nmrRetryReleaseHeld: () => number }).__nmrRetryReleaseHeld = releaseHeld
              heldRequestId = entry.id
              state.holdNextResponse = false
            }
            const shouldFail = state.armed && (state.failRemaining === undefined
              ? state.injected === 0
              : state.failRemaining > 0)
            if (shouldFail) {
              state.injected += 1
              if (state.failRemaining !== undefined) state.failRemaining -= 1
              state.errorRequestId = entry.id
              state.failedRequestIds.push(entry.id)
              queueMicrotask(() => worker.dispatchEvent(new MessageEvent('message', {
                data: { id: entry.id, error: tag },
              })))
              return
            }
          }
          if (transfer === undefined) forward(message)
          else forward(message, transfer)
        }) as MessagePort['postMessage']
        return channel
      },
    })
    window.MessageChannel = wrapped
  }, errorText)
}

const readProbe = (page: Page) => page.evaluate(
  () => (window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe,
)

async function applyDrawingOptions(page: Page, spec: MoleculeSpec): Promise<void> {
  await page.evaluate(options => {
    window.ketcher!.editor.setOptions(JSON.stringify(options))
  }, spec.options)
  await expect.poll(() => page.evaluate(() => {
    const options = window.ketcher!.editor.options() as unknown as DrawingOptions
    return {
      bondLength: options.bondLength,
      bondThickness: options.bondThickness,
      fontsz: options.fontsz,
    }
  })).toEqual({
    bondLength: spec.options.bondLength,
    bondThickness: spec.options.bondThickness,
    fontsz: spec.options.fontsz,
  })
}

async function prepareMolecule(page: Page, spec: MoleculeSpec): Promise<void> {
  await page.evaluate(async (smiles) => {
    await window.ketcher!.setMolecule(smiles)
    window.ketcher!.editor.selection('all')
  }, spec.smiles)
  await applyDrawingOptions(page, spec)
}

async function switchDocument(page: Page, index: number): Promise<void> {
  const tab = page.getByRole('tab').nth(index)
  await tab.locator('.document-tab-name').click()
  await waitForTabEditor(page, tab)
}

async function onlyResultWindow(page: Page): Promise<Locator> {
  const windows = page.locator('[data-nmr-window-id]')
  await expect(windows).toHaveCount(1, { timeout: 30_000 })
  return windows.first()
}

async function waitForResult(result: Locator): Promise<void> {
  await expect(nmrContent(result).locator('.nmr-shift-label').first()).toBeVisible({ timeout: 90_000 })
}

async function closeResult(result: Locator): Promise<void> {
  await result.getByRole('button', { name: '关闭 NMR 预测' }).click()
}

interface ResultSnapshot {
  id: string
  nucleus: string
  title: string
  labels: string[]
  peaks: Array<{ id: string; stroke: string }>
  spectrumText: string
  structure: {
    atomCount: number
    atoms: Array<{ id: number; label: string; x: number; y: number }>
    signals: Array<{ id: string; atoms: number[]; distances: number[]; text: string }>
    style: {
      strokeWidths: string[]
      fontSizes: string[]
      viewBox: string | null
    }
  }
}

async function captureResult(result: Locator): Promise<ResultSnapshot> {
  await waitForResult(result)
  const id = await result.getAttribute('data-nmr-window-id') ?? ''
  const nucleus = await result.getAttribute('data-nmr-nucleus') ?? ''
  const title = (await result.locator('.nmr-titlebar strong').innerText()).trim()
  const labels = await nmrContent(result).locator('.nmr-shift-label').evaluateAll(nodes =>
    nodes.map(node => node.childNodes[0]?.textContent?.trim() ?? ''))
  const peaks = await nmrContent(result).locator('.nmr-spectrum [data-nmr-peak]').evaluateAll(nodes =>
    nodes.map(node => ({ id: node.getAttribute('data-nmr-peak') ?? '', stroke: getComputedStyle(node).stroke })))
  const spectrumText = ((await nmrContent(result).locator('.nmr-spectrum').textContent()) ?? '').trim()
  const structure = await nmrContent(result).locator('.nmr-structure svg').evaluate((element) => {
    const svg = element as SVGSVGElement
    const rootInverse = svg.getCTM()?.inverse()
    const atoms = [...svg.querySelectorAll<SVGGraphicsElement>('[data-atom-id]')].flatMap((atom) => {
      const matrix = atom.getCTM()
      if (!matrix || !rootInverse) return []
      const box = atom.getBBox()
      const point = svg.createSVGPoint()
      point.x = box.x + box.width / 2
      point.y = box.y + box.height / 2
      const center = point.matrixTransform(rootInverse.multiply(matrix))
      return [{
        id: Number(atom.getAttribute('data-atom-id')),
        label: (atom.textContent ?? '').trim(),
        x: Number(center.x.toFixed(3)),
        y: Number(center.y.toFixed(3)),
      }]
    }).sort((left, right) => left.id - right.id)
    const signals = [...svg.querySelectorAll<SVGGElement>('[data-nmr-signal]')].map((group) => {
      const targets = [...group.querySelectorAll<SVGCircleElement>('circle')].map((circle) => {
        const cx = Number(circle.getAttribute('cx'))
        const cy = Number(circle.getAttribute('cy'))
        const nearest = atoms.reduce((best, atom) => {
          const distance = Math.hypot(atom.x - cx, atom.y - cy)
          return distance < best.distance ? { id: atom.id, distance } : best
        }, { id: -1, distance: Number.POSITIVE_INFINITY })
        return nearest
      })
      targets.sort((left, right) => left.id - right.id)
      return {
        id: group.dataset.nmrSignal ?? '',
        atoms: targets.map(item => item.id),
        distances: targets.map(item => Number(item.distance.toFixed(3))),
        text: (group.querySelector('.nmr-shift-label')?.textContent ?? '').trim(),
      }
    }).sort((left, right) => left.id.localeCompare(right.id))
    const strokeWidths = [...new Set([...svg.querySelectorAll<SVGElement>('path,line,polyline,polygon')]
      .map(node => getComputedStyle(node).strokeWidth).filter(Boolean))].sort()
    const fontSizes = [...new Set([...svg.querySelectorAll<SVGElement>('text')]
      .map(node => getComputedStyle(node).fontSize).filter(Boolean))].sort()
    return {
      atomCount: atoms.length,
      atoms,
      signals,
      style: { strokeWidths, fontSizes, viewBox: svg.getAttribute('viewBox') },
    }
  })
  return { id, nucleus, title, labels, peaks, spectrumText, structure }
}

interface ExportFacts {
  path: string
  sha256: string
  atomCount: number
  titleNucleus: string | null
  peakIds: string[]
  peakLabels: string[]
  signalGroups: number
  hasPpm: boolean
  text: string
}

function inspectExport(svg: string, filePath: string): ExportFacts {
  const titleNucleus = /(¹H|¹³C) NMR 预测/.exec(svg)?.[1] ?? null
  const peakIds = [...svg.matchAll(/data-nmr-peak="([^"]+)"/g)].map(match => match[1])
  const peakLabels = [...svg.matchAll(/class="nmr-peak"[^>]*\/>\s*<text[^>]*>([^<]+)<\/text>/g)]
    .map(match => match[1].trim())
  return {
    path: filePath,
    sha256: createHash('sha256').update(svg).digest('hex'),
    atomCount: (svg.match(/data-atom-id="/g) ?? []).length,
    titleNucleus,
    peakIds,
    peakLabels,
    signalGroups: (svg.match(/data-nmr-signal="/g) ?? []).length,
    hasPpm: svg.includes('δ / ppm'),
    text: svg,
  }
}

async function downloadSvg(page: Page, result: Locator, fileName: string): Promise<ExportFacts> {
  await result.getByTestId('nmr-export-toggle').click()
  const downloaded = page.waitForEvent('download', { timeout: 30_000 })
  await result.getByTestId('nmr-export-svg').click()
  const dialog = page.getByRole('dialog', { name: '保存文件' })
  await expect(dialog).toBeVisible()
  await dialog.locator('input[name="filename"]').fill(fileName)
  await dialog.getByRole('button', { name: '下载', exact: true }).click()
  const download = await downloaded
  const target = artifactPath(path.join('downloads', fileName))
  await mkdir(path.dirname(target), { recursive: true })
  await download.saveAs(target)
  return inspectExport(await readFile(target, 'utf8'), target)
}

const cleanExport = (value: ExportFacts): Omit<ExportFacts, 'text'> => {
  const { text: _text, ...facts } = value
  return facts
}

for (const nucleus of ['1H', '13C'] as const) {
  test(`${nucleus}：A/B 正常成功对照后，仅首次预测失败并切稿，同窗重试仍按 A`, async ({}, testInfo) => {
    test.setTimeout(300_000)
    const tag = `单次注入：${nucleus}`
    const { page } = await launchApp()
    await installNmrProbe(page, tag)

    // 正常成功对照 A：乙醇 + 较粗线宽、较大字号的绘图选项。
    await prepareMolecule(page, ETHANOL)
    await openNmr(page, nucleus)
    const controlAWindow = await onlyResultWindow(page)
    const controlA = await captureResult(controlAWindow)
    const controlAExport = await downloadSvg(page, controlAWindow, `${nucleus}-control-A-ethanol.svg`)
    const transportA = await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)
    await closeResult(controlAWindow)
    await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)
    expect(transportA, 'A 对照应由真实 Worker 计算').toBe('worker')

    // 正常成功对照 B：苯酚 + 较细线宽、较小字号的绘图选项。
    await page.getByTestId('new-document-tab').click()
    await waitForTabEditor(page, page.getByRole('tab').nth(1))
    await prepareMolecule(page, PHENOL)
    await openNmr(page, nucleus)
    const controlBWindow = await onlyResultWindow(page)
    const controlB = await captureResult(controlBWindow)
    const controlBExport = await downloadSvg(page, controlBWindow, `${nucleus}-control-B-phenol.svg`)
    const transportB = await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)
    await closeResult(controlBWindow)
    await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)
    expect(transportB, 'B 对照应由真实 Worker 计算').toBe('worker')

    // 成功对照必须可区分，否则本组失败证据没有判别力。
    expect(controlA.nucleus, 'A 核种').toBe(nucleus)
    expect(controlB.nucleus, 'B 核种').toBe(nucleus)
    expect(controlA.structure.atomCount, 'A 与 B 结构原子数应可区分').not.toBe(controlB.structure.atomCount)
    expect(controlA.labels, 'A 与 B 位移标签应可区分').not.toEqual(controlB.labels)
    expect(controlA.structure.style, 'A 与 B 绘图样式应可区分').not.toEqual(controlB.structure.style)
    expect(controlAExport.atomCount, 'A 对照导出应含完整结构').toBe(controlA.structure.atomCount)
    expect(controlBExport.atomCount, 'B 对照导出应含完整结构').toBe(controlB.structure.atomCount)

    await saveArtifact(`${nucleus}-control-A.json`, {
      molecule: ETHANOL,
      result: controlA,
      export: cleanExport(controlAExport),
      input: (await readProbe(page)).requests[0],
    })
    await saveArtifact(`${nucleus}-control-B.json`, {
      molecule: PHENOL,
      result: controlB,
      export: cleanExport(controlBExport),
      input: (await readProbe(page)).requests[1],
    })
    await saveArtifact(`${nucleus}-control-A-ethanol.svg`, controlAExport.text)
    await saveArtifact(`${nucleus}-control-B-phenol.svg`, controlBExport.text)

    // 回到 A，并清掉此前成功对照的通道标记；武装后才开始本次任务的第一次预测。
    await switchDocument(page, 0)
    expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size), '切回后活动稿应为 A 的乙醇重原子').toBe(3)
    await applyDrawingOptions(page, ETHANOL)
    await page.evaluate(() => { delete document.documentElement.dataset.nmrTransport })
    const before = await readProbe(page)
    const beforeRequests = before.requests.length
    await page.evaluate(() => {
      ;(window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe.armed = true
    })

    await openNmr(page, nucleus)
    const retryWindow = await onlyResultWindow(page)
    const initialWindowId = await retryWindow.getAttribute('data-nmr-window-id')
    await expect(retryWindow.getByTestId('nmr-error-text')).toContainText(tag, { timeout: 60_000 })
    await expect(retryWindow.locator('.nmr-loading-body small')).toHaveText(FAILED_HINT.zh)
    await expect(retryWindow.getByTestId('nmr-retry')).toBeVisible()
    await expect.poll(async () => (await readProbe(page)).injected).toBe(1)
    const afterFailure = await readProbe(page)
    const afterFailureTransport = await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)
    await page.screenshot({ path: artifactPath(`${nucleus}-01-first-prediction-error.png`) })
    await saveArtifact(`${nucleus}-failure-state.json`, {
      windowId: initialWindowId,
      errorText: await retryWindow.getByTestId('nmr-error-text').innerText(),
      failureHint: await retryWindow.locator('.nmr-loading-body small').innerText(),
      retryVisible: await retryWindow.getByTestId('nmr-retry').isVisible(),
      injection: afterFailure,
      transportAfterFailure: afterFailureTransport,
    })

    // 切到 B（仅苯酚、B 样式）；重试原结果窗，而不是另开。
    await switchDocument(page, 1)
    expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size), '重试时活动稿应为 B 的苯酚重原子').toBe(7)
    await applyDrawingOptions(page, PHENOL)
    await retryWindow.getByTestId('nmr-retry').click()
    await expect(retryWindow.getByTestId('nmr-error-text')).toHaveCount(0)
    const observed = await captureResult(retryWindow)
    const transportAfterRetry = await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)
    const windowIdsAfterRetry = await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('data-nmr-window-id')))
    const observedExport = await downloadSvg(page, retryWindow, `${nucleus}-retry-observed.svg`)
    await page.screenshot({ path: artifactPath(`${nucleus}-02-same-window-retry-observed.png`) })

    const finalProbe = await readProbe(page)
    await saveArtifact(`${nucleus}-retry-observation.json`, {
      expectedControl: 'control-A (ethanol)',
      activeInputBeforeRetry: PHENOL,
      initialWindowId,
      windowIdsAfterRetry,
      observed,
      export: cleanExport(observedExport),
      probe: finalProbe,
      transportAfterFailure: afterFailureTransport,
      transportAfterRetry,
    })
    await saveArtifact(`${nucleus}-retry-observed.svg`, observedExport.text)

    const retryRequests = finalProbe.requests.slice(beforeRequests)
    expect.soft(windowIdsAfterRetry, '重试必须仍只有一个原结果窗').toEqual([initialWindowId])
    expect.soft(observed.nucleus, '重试结果核种').toBe(nucleus)
    expect.soft(observed.labels, '重试位移标签应按 A 乙醇').toEqual(controlA.labels)
    expect.soft(observed.structure.atomCount, '重试结构图原子数应按 A').toBe(controlA.structure.atomCount)
    expect.soft(observed.structure.atoms, '重试结构图应按 A').toEqual(controlA.structure.atoms)
    expect.soft(observed.structure.signals, '重试峰的原子归属应按 A').toEqual(controlA.structure.signals)
    expect.soft(observed.structure.style, '重试结构图样式应按发起时 A 的选项').toEqual(controlA.structure.style)
    expect.soft(observed.structure.style, '重试样式不得采用 B 的选项').not.toEqual(controlB.structure.style)
    expect.soft(observed.peaks, '重试谱峰应按 A').toEqual(controlA.peaks)
    expect.soft(observed.spectrumText.includes('ppm'), '单位 ppm 可见').toBe(true)
    expect.soft(observedExport.sha256 === controlAExport.sha256 || (
      observedExport.atomCount === controlAExport.atomCount &&
      observedExport.titleNucleus === controlAExport.titleNucleus &&
      JSON.stringify(observedExport.peakIds) === JSON.stringify(controlAExport.peakIds) &&
      observedExport.hasPpm
    ), '实际下载的导出应按 A').toBe(true)
    expect.soft(observedExport.atomCount, '导出结构原子数应按 A').toBe(controlAExport.atomCount)
    expect.soft(observedExport.titleNucleus, '导出核种标题应按 A').toBe(controlAExport.titleNucleus)
    expect.soft(observedExport.peakIds, '导出谱峰应按 A').toEqual(controlAExport.peakIds)
    expect.soft(observedExport.peakLabels, '导出谱峰位移应按 A').toEqual(controlAExport.peakLabels)
    expect.soft(observedExport.signalGroups, '导出归属组数应按 A').toBe(controlA.structure.signals.length)
    expect.soft(observedExport.hasPpm, '导出应含 ppm 单位').toBe(true)
    expect.soft(finalProbe.injected, '只注入一次').toBe(1)
    expect.soft(afterFailureTransport, '首次错误没有走 Worker 不可用兜底').toBeNull()
    expect.soft(transportAfterRetry, '重试应由真实 Worker 预测成功').toBe('worker')
    expect.soft(retryRequests.length, '本任务恰有两次真实 predict 消息').toBe(2)
    if (retryRequests.length == 2) {
      expect.soft(retryRequests[0].id, '注入错误必须用第一条请求的同 ID').toBe(finalProbe.errorRequestId)
      expect.soft(retryRequests[0].nucleus, '首次输入核种').toBe(nucleus)
      expect.soft(retryRequests[1].nucleus, '重试输入核种').toBe(nucleus)
      expect.soft(retryRequests[0].atomCount, '首次输入应是乙醇的 3 个重原子').toBe(3)
      expect.soft(retryRequests[1].structure, '重试输入结构必须仍是 A').toBe(retryRequests[0].structure)
      expect.soft(retryRequests[1].structure, '重试输入结构不得是切换后的 B').not.toBe(
        (await readProbe(page)).requests[beforeRequests - 1]?.structure,
      )
    }
    await testInfo.attach(`${nucleus}-captured-observation.json`, {
      body: JSON.stringify({ observed, expected: controlA, retryRequests }, null, 2),
      contentType: 'application/json',
    })
  })
}

test('¹³C 关闭失败的 A 窗后从 B 新开同核种，必须采用 B 的输入', async () => {
  const { page } = await launchApp()
  const tag = '关闭前的单次预测失败'
  await installNmrProbe(page, tag)
  await prepareMolecule(page, ETHANOL)
  await page.evaluate(() => {
    ;(window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe.armed = true
  })
  await openNmr(page, '13C')
  const oldWindow = await onlyResultWindow(page)
  await expect(oldWindow.getByTestId('nmr-error-text')).toContainText(tag)
  const oldId = await oldWindow.getAttribute('data-nmr-window-id')
  expect(oldId).toBeTruthy()
  await closeResult(oldWindow)
  await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepareMolecule(page, PHENOL)
  await openNmr(page, '13C')
  const newWindow = await onlyResultWindow(page)
  const result = await captureResult(newWindow)
  const svg = await downloadSvg(page, newWindow, '13C-reopened-phenol.svg')
  const probe = await readProbe(page)
  await saveArtifact('13C-reopened.json', { oldId, result, probe, export: cleanExport(svg) })
  expect(result.id).toBeTruthy()
  expect(result.id).not.toBe(oldId)
  expect(result.nucleus).toBe('13C')
  expect(probe.injected).toBe(1)
  expect(probe.requests.map(input => input.atomCount)).toEqual([3, 7])
  expect(probe.errorRequestId).toBe(probe.requests[0].id)
  expect(result.structure.atomCount).toBe(7)
  expect(result.labels).toHaveLength(4)
  expect(svg.atomCount).toBe(7)
  expect(svg.titleNucleus).toBe('¹³C')
  expect(svg.hasPpm).toBe(true)
  expect(svg.signalGroups).toBe(result.structure.signals.length)
})

async function selectEthanolInMixture(page: Page): Promise<{ atoms: number[]; bonds: number[] }> {
  const selected = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct() as unknown as {
      atoms: Map<number, { label?: string }>
      bonds: Map<number, { begin: number; end: number }>
    }
    const oxygen = [...struct.atoms.entries()].find(([, atom]) => atom.label === 'O')?.[0]
    if (oxygen === undefined) throw new Error('找不到用于定位乙醇的氧原子')
    const bonds = [...struct.bonds.entries()].map(([id, bond]) => ({ id, begin: bond.begin, end: bond.end }))
    const atoms = new Set<number>([oxygen])
    for (let changed = true; changed;) {
      changed = false
      for (const bond of bonds) {
        if (atoms.has(bond.begin) === atoms.has(bond.end)) continue
        if (!atoms.has(bond.begin)) {
          atoms.add(bond.begin)
          changed = true
        }
        if (!atoms.has(bond.end)) {
          atoms.add(bond.end)
          changed = true
        }
      }
    }
    const selectedBonds = bonds.filter(bond => atoms.has(bond.begin) && atoms.has(bond.end)).map(bond => bond.id)
    window.ketcher!.editor.selection({ atoms: [...atoms], bonds: selectedBonds })
    return { atoms: [...atoms], bonds: selectedBonds }
  })
  await expect.poll(() => page.evaluate(() => {
    const selected = window.ketcher!.editor.selection() as unknown as { atoms?: number[]; bonds?: number[] }
    return { atoms: selected.atoms?.length ?? 0, bonds: selected.bonds?.length ?? 0 }
  })).toEqual({ atoms: selected.atoms.length, bonds: selected.bonds.length })
  return selected
}

const resultWindowFor = (page: Page, nucleus: '1H' | '13C'): Locator =>
  page.locator(`[data-nmr-window-id][data-nmr-nucleus="${nucleus}"]`)

test('A→B→A 后在 A 改选、改结构、改绘图选项，原窗重试仍按发起时乙醇选区', async ({}, testInfo) => {
  test.setTimeout(300_000)
  const nucleus = '1H' as const
  const tag = 'A→B→A 单次注入'
  const { page } = await launchApp()
  await installNmrProbe(page, tag)
  await page.evaluate(async () => { await window.ketcher!.setMolecule('CCO.c1ccccc1') })
  await applyDrawingOptions(page, ETHANOL)
  const originalSelection = await selectEthanolInMixture(page)
  expect(originalSelection.atoms, '发起时选中的是乙醇的三个重原子').toHaveLength(3)
  expect(originalSelection.bonds, '发起时选中的是乙醇的两条键').toHaveLength(2)
  await page.evaluate(() => {
    ;(window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe.armed = true
  })
  await openNmr(page, nucleus)
  const originalWindow = await onlyResultWindow(page)
  const originalId = await originalWindow.getAttribute('data-nmr-window-id')
  await expect(originalWindow.getByTestId('nmr-error-text')).toContainText(tag, { timeout: 60_000 })
  await expect.poll(async () => (await readProbe(page)).injected).toBe(1)
  const failureProbe = await readProbe(page)
  expect(failureProbe.requests, '失败前只应有一条预测输入').toHaveLength(1)
  expect(failureProbe.requests[0].atomCount, '发起时输入是选中的乙醇，不是整张混合稿').toBe(3)

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepareMolecule(page, PHENOL)
  await switchDocument(page, 0)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await prepareMolecule(page, MUTATED_INPUT)
  const changedAtoms = await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)
  expect(changedAtoms, '重试前活动稿已改为乙酸').toBe(4)
  await saveArtifact('ABA-01-before-retry.json', {
    originalId,
    originalSelection,
    currentMolecule: MUTATED_INPUT,
    failureProbe,
  })

  await originalWindow.getByTestId('nmr-retry').click()
  await expect(originalWindow.getByTestId('nmr-error-text')).toHaveCount(0)
  const observed = await captureResult(originalWindow)
  const observedExport = await downloadSvg(page, originalWindow, 'ABA-1H-retry-observed.svg')
  const finalProbe = await readProbe(page)
  const windowIds = await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-nmr-window-id')))
  await saveArtifact('ABA-01-retry-observation.json', {
    originalId,
    windowIds,
    observed,
    export: cleanExport(observedExport),
    probe: finalProbe,
  })
  await testInfo.attach('ABA-01-retry-observation.json', {
    body: JSON.stringify({ originalId, windowIds, observed, probe: finalProbe }, null, 2),
    contentType: 'application/json',
  })

  const retryRequests = finalProbe.requests
  expect.soft(windowIds, '仍在原结果窗').toEqual([originalId])
  expect.soft(observed.nucleus, '核种保持').toBe(nucleus)
  expect.soft(observed.labels, '重试位移仍按发起时乙醇').toEqual(EXPECTED[nucleus].ethanolLabels)
  expect.soft(observed.structure.atomCount, '重试结构原子数仍按发起时乙醇').toBe(EXPECTED[nucleus].ethanolAtoms)
  expect.soft(observed.structure.style.strokeWidths, '重试样式仍按发起时 A 的线宽').toContain('6px')
  expect.soft(observed.structure.style.fontSizes, '重试样式仍按发起时 A 的字号').toContain('22px')
  expect.soft(observedExport.atomCount, '下载导出结构仍按发起时乙醇').toBe(EXPECTED[nucleus].ethanolAtoms)
  expect.soft(observedExport.peakLabels, '下载导出位移仍按发起时乙醇').toEqual(EXPECTED[nucleus].ethanolLabels)
  expect.soft(observedExport.hasPpm, '导出单位').toBe(true)
  expect.soft(finalProbe.injected, '仍只注入一次').toBe(1)
  expect.soft(retryRequests, '失败与重试两条请求').toHaveLength(2)
  if (retryRequests.length === 2) {
    expect.soft(retryRequests[1].nucleus, '重试核种').toBe(nucleus)
    expect.soft(retryRequests[1].structure, '重试输入仍为发起时选区 KET 转换出的乙醇').toBe(retryRequests[0].structure)
    expect.soft(retryRequests[1].atomCount, '重试输入保持三个重原子').toBe(3)
  }
})

for (const retryOrder of [['13C', '1H'], ['1H', '13C']] as const) {
  test(`¹H／¹³C 交错重试（${retryOrder.join('→')}）：切稿后各按原任务核种与 A 乙醇成功`, async ({}, testInfo) => {
    test.setTimeout(300_000)
    const tag = '交错单次注入'
    const { page } = await launchApp()
    await installNmrProbe(page, tag)
    await prepareMolecule(page, ETHANOL)
    await page.evaluate(() => {
      const probe = (window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe
      probe.armed = true
      probe.failRemaining = 2
    })
    await openNmr(page, '1H')
    const proton = resultWindowFor(page, '1H')
    await expect(proton).toHaveCount(1, { timeout: 30_000 })
    const protonId = await proton.getAttribute('data-nmr-window-id')
    await expect(proton.getByTestId('nmr-error-text')).toContainText(tag, { timeout: 60_000 })
    await expect.poll(async () => (await readProbe(page)).injected).toBe(1)
    await openNmr(page, '13C')
    const carbon = resultWindowFor(page, '13C')
    await expect(carbon).toHaveCount(1, { timeout: 30_000 })
    const carbonId = await carbon.getAttribute('data-nmr-window-id')
    await expect(carbon.getByTestId('nmr-error-text')).toContainText(tag, { timeout: 60_000 })
    await expect.poll(async () => (await readProbe(page)).injected).toBe(2)
    const failedProbe = await readProbe(page)
    await saveArtifact(`interleaved-${retryOrder.join('-')}-01-failed.json`, {
      protonId,
      carbonId,
      failedProbe,
      visibleWindowIds: await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
        nodes.map(node => node.getAttribute('data-nmr-window-id'))),
    })

    await page.getByTestId('new-document-tab').click()
    await waitForTabEditor(page, page.getByRole('tab').nth(1))
    await prepareMolecule(page, PHENOL)
    for (const nucleus of retryOrder) {
      const target = nucleus === '1H' ? proton : carbon
      // 两窗级叠时下层窗的按钮会被上层窗遮住；直接触发同一个按钮的点击处理，才能交错重试。
      await target.getByTestId('nmr-retry').evaluate(button => (button as HTMLElement).click())
    }
    await Promise.all([waitForResult(proton), waitForResult(carbon)])
    const observed = {
      '1H': await captureResult(proton),
      '13C': await captureResult(carbon),
    }
    const finalProbe = await readProbe(page)
    const windowIds = await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('data-nmr-window-id')))
    await saveArtifact(`interleaved-${retryOrder.join('-')}-02-observed.json`, {
      retryOrder,
      protonId,
      carbonId,
      windowIds,
      observed,
      probe: finalProbe,
      transport: await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null),
    })
    await testInfo.attach(`interleaved-${retryOrder.join('-')}-observed.json`, {
      body: JSON.stringify({ retryOrder, observed, probe: finalProbe }, null, 2),
      contentType: 'application/json',
    })

    expect.soft(windowIds.slice().sort(), '两个原窗均保留，无另开窗')
      .toEqual([protonId, carbonId].sort())
    expect.soft(finalProbe.injected, '两个核种各失败一次').toBe(2)
    expect.soft(finalProbe.failedRequestIds, '两次注入各用一条请求 ID').toEqual(failedProbe.requests.map(item => item.id))
    expect.soft(finalProbe.requests, '失败两次、重试两次').toHaveLength(4)
    for (const nucleus of ['1H', '13C'] as const) {
      const initial = failedProbe.requests.find(item => item.nucleus === nucleus)
      const retry = finalProbe.requests.slice(2).find(item => item.nucleus === nucleus)
      expect.soft(initial?.atomCount, `${nucleus} 首次输入为乙醇`).toBe(3)
      expect.soft(retry?.atomCount, `${nucleus} 重试输入仍为乙醇`).toBe(3)
      expect.soft(retry?.structure, `${nucleus} 重试输入等于自己的首次输入`).toBe(initial?.structure)
    }
    for (const nucleus of ['1H', '13C'] as const) {
      expect.soft(observed[nucleus].nucleus, `${nucleus} 窗核种`).toBe(nucleus)
      expect.soft(observed[nucleus].labels, `${nucleus} 重试位移为乙醇`).toEqual(EXPECTED[nucleus].ethanolLabels)
      expect.soft(observed[nucleus].structure.atomCount, `${nucleus} 重试结构为乙醇`).toBe(EXPECTED[nucleus].ethanolAtoms)
      expect.soft(observed[nucleus].structure.style.strokeWidths, `${nucleus} 重试线宽为 A`).toContain('6px')
      expect.soft(observed[nucleus].structure.style.fontSizes, `${nucleus} 重试字号为 A`).toContain('22px')
    }
    expect(await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null), '真实 Worker 计算').toBe('worker')
  })
}

test('¹³C 关闭挂起 A 窗时，迟到结果不改写已排队并随后成功的 B 窗', async () => {
  test.setTimeout(300_000)
  const { page } = await launchApp()
  await installNmrProbe(page, '迟到响应')
  await prepareMolecule(page, ETHANOL)
  await page.evaluate(() => {
    ;(window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe.holdNextResponse = true
  })
  await openNmr(page, '13C')
  const oldWindow = await onlyResultWindow(page)
  const oldId = await oldWindow.getAttribute('data-nmr-window-id')
  await expect(oldWindow.getByTestId('nmr-loading-text')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await readProbe(page)).heldResponseIds.length, { timeout: 120_000 }).toBe(1)
  const heldProbe = await readProbe(page)
  expect(heldProbe.requests).toHaveLength(1)
  expect(heldProbe.requests[0].atomCount).toBe(3)
  expect(heldProbe.heldResponseIds).toEqual([heldProbe.requests[0].id])
  await closeResult(oldWindow)
  await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepareMolecule(page, PHENOL)
  await openNmr(page, '13C')
  const newWindow = await onlyResultWindow(page)
  const newId = await newWindow.getAttribute('data-nmr-window-id')
  expect(newId).not.toBe(oldId)
  await expect(newWindow.getByTestId('nmr-loading-text')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1000)
  const queuedProbe = await readProbe(page)
  expect(queuedProbe.requests, 'A 的 Worker 响应仍挂起时，B 的 predict 只能在全局队列排队').toHaveLength(1)
  expect(queuedProbe.heldResponseIds).toHaveLength(1)
  expect(await nmrContent(newWindow).locator('.nmr-shift-label').count()).toBe(0)

  const released = await page.evaluate(() => (window as unknown as { __nmrRetryReleaseHeld: () => number }).__nmrRetryReleaseHeld())
  expect(released).toBe(1)
  const observed = await captureResult(newWindow)
  const finalProbe = await readProbe(page)
  const windowIds = await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-nmr-window-id')))
  const exported = await downloadSvg(page, newWindow, 'late-close-13C-B-observed.svg')
  await saveArtifact('late-close-13C.json', {
    oldId,
    newId,
    windowIds,
    heldProbe,
    queuedProbe,
    released,
    observed,
    probe: finalProbe,
    export: cleanExport(exported),
  })
  expect(windowIds, '旧 A 窗保持关闭，仅新的 B 窗').toEqual([newId])
  expect(observed.nucleus).toBe('13C')
  expect(observed.labels).toEqual(EXPECTED['13C'].phenolLabels)
  expect(observed.structure.atomCount).toBe(EXPECTED['13C'].phenolAtoms)
  expect(observed.structure.style.strokeWidths).toContain('2px')
  expect(observed.structure.style.fontSizes).not.toContain('22px')
  expect(exported.atomCount).toBe(EXPECTED['13C'].phenolAtoms)
  expect(exported.peakLabels).toEqual(EXPECTED['13C'].phenolLabels)
  expect(exported.hasPpm).toBe(true)
  expect(finalProbe.requests, '挂起的 A 请求先完成，随后真实计算 B').toHaveLength(2)
  expect(finalProbe.requests[0].atomCount).toBe(3)
  expect(finalProbe.requests[1].atomCount).toBe(7)
  expect(finalProbe.requests[1].structure).not.toBe(finalProbe.requests[0].structure)
})

type UiLocale = keyof typeof FAILED_HINT
type NoStructureMode = 'empty' | 'capture-exception'

async function enterEnglish(page: Page): Promise<void> {
  await selectEnglishForNextLaunch(page)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('editor-status')).toHaveText(/Molecular structure editor ready/, { timeout: 45_000 })
}

async function openNmrForLocale(page: Page, nucleus: '1H' | '13C', locale: UiLocale): Promise<void> {
  if (locale === 'zh') {
    await openNmr(page, nucleus)
    return
  }
  const group = page.getByRole('button', { name: 'NMR prediction', exact: true })
  if (await group.isVisible()) await group.click({ delay: 550 })
  else await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: nucleus === '1H' ? '¹H prediction' : '¹³C prediction', exact: true }).click()
}

async function runNoStructureCase(locale: UiLocale, mode: NoStructureMode): Promise<void> {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  if (locale === 'en') await enterEnglish(page)
  await installNmrProbe(page, `${locale} ${mode} unused injection`)
  let message = ''
  if (mode === 'capture-exception') {
    await prepareMolecule(page, ETHANOL)
    await page.evaluate(() => window.ketcher!.editor.selection(null))
    message = `${locale} capture failure`
    await page.evaluate((text) => {
      const editor = window.ketcher!.editor as unknown as { struct: () => unknown }
      const original = editor.struct.bind(window.ketcher!.editor)
      ;(window as unknown as { __restoreCapture: () => void }).__restoreCapture = () => {
        editor.struct = original
      }
      editor.struct = () => {
        throw new Error(text)
      }
    }, message)
  } else {
    expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size), '真实空画布').toBe(0)
  }

  await openNmrForLocale(page, '1H', locale)
  const result = await onlyResultWindow(page)
  const originalId = await result.getAttribute('data-nmr-window-id')
  const error = result.getByTestId('nmr-error-text')
  const hint = result.locator('.nmr-loading-body small')
  await expect(error).toContainText(locale === 'en' ? 'Prediction failed:' : '预测失败：', { timeout: 15_000 })
  if (mode === 'capture-exception') await expect(error).toContainText(`Error: ${message}`)
  else await expect(error).toContainText('未能从输入构建出任何原子')
  const initialError = await error.innerText()
  const initialHint = await hint.innerText()
  expect.soft(initialHint, '未取到结构使用批准的无重试提示').toBe(NO_STRUCTURE_HINT[locale])
  expect.soft(await result.getByTestId('nmr-retry').count(), '未取到结构不提供重试').toBe(0)
  expect(await nmrContent(result).locator('.nmr-shift-label').count(), '未取到结构不显示结果').toBe(0)
  const failureProbe = await readProbe(page)
  expect(failureProbe.injected).toBe(0)
  expect(failureProbe.requests, '没有结构时不预测也不取谱库').toHaveLength(0)
  expect(await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)).toBeNull()
  await saveArtifact(`no-structure-${locale}-${mode}-01-error.json`, {
    originalId,
    mode,
    errorText: initialError,
    hintText: initialHint,
    retryCount: await result.getByTestId('nmr-retry').count(),
    failureProbe,
  })

  if (mode === 'capture-exception') {
    await page.evaluate(() => {
      ;(window as unknown as { __restoreCapture: () => void }).__restoreCapture()
    })
  }
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepareMolecule(page, PHENOL)
  await page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { structSelected: (...args: unknown[]) => unknown }
    const original = editor.structSelected.bind(window.ketcher!.editor)
    let calls = 0
    ;(window as unknown as { __readBStructSelectedCalls: () => number }).__readBStructSelectedCalls = () => calls
    editor.structSelected = (...args: unknown[]) => {
      calls += 1
      return original(...args)
    }
  })
  await page.waitForTimeout(150)
  const afterSwitch = await readProbe(page)
  const readBStructSelectedCalls = await page.evaluate(() =>
    (window as unknown as { __readBStructSelectedCalls: () => number }).__readBStructSelectedCalls())
  const windowIds = await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-nmr-window-id')))
  const afterSwitchError = await error.innerText()
  const afterSwitchHint = await hint.innerText()
  const afterSwitchRetryCount = await result.getByTestId('nmr-retry').count()
  await saveArtifact(`no-structure-${locale}-${mode}-02-after-switch.json`, {
    originalId,
    mode,
    windowIds,
    errorText: afterSwitchError,
    hintText: afterSwitchHint,
    retryCount: afterSwitchRetryCount,
    readBStructSelectedCalls,
    probe: afterSwitch,
    transport: await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null),
    shiftLabelCount: await nmrContent(result).locator('.nmr-shift-label').count(),
  })
  expect(windowIds, '仍为原错误窗').toEqual([originalId])
  expect(afterSwitchError, '切稿不改变原异常诊断').toBe(initialError)
  expect.soft(afterSwitchHint, '切稿后仍用批准的无重试提示').toBe(NO_STRUCTURE_HINT[locale])
  expect.soft(afterSwitchRetryCount, '切稿后也不出现重试').toBe(0)
  expect(await nmrContent(result).locator('.nmr-shift-label').count(), '切稿不产生结果').toBe(0)
  expect(readBStructSelectedCalls, '切稿后不调用 B 的选区采集').toBe(0)
  expect(afterSwitch.requests, '切稿后仍不发送预测').toHaveLength(0)
  expect(afterSwitch.injected).toBe(0)
  expect(await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)).toBeNull()

  if (locale === 'zh') await closeResult(result)
  else await result.locator('.nmr-window-controls button').last().click()
  await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)
  await openNmrForLocale(page, '1H', locale)
  const newWindow = await onlyResultWindow(page)
  const newId = await newWindow.getAttribute('data-nmr-window-id')
  await waitForResult(newWindow)
  const observed = await captureResult(newWindow)
  const newTaskProbe = await readProbe(page)
  await saveArtifact(`no-structure-${locale}-${mode}-03-new-task.json`, {
    originalId,
    newId,
    observed,
    newTaskProbe,
  })
  expect(newId, '显式从 B 新发起才是新任务').not.toBe(originalId)
  expect(observed.nucleus).toBe('1H')
  expect(observed.labels, '新任务采用当前 B 的苯酚').toEqual(EXPECTED['1H'].phenolLabels)
  expect(observed.structure.atomCount).toBe(EXPECTED['1H'].phenolAtoms)
  expect(newTaskProbe.injected).toBe(0)
  expect(newTaskProbe.requests, '新任务真实预测 B').toHaveLength(1)
  expect(newTaskProbe.requests[0].atomCount).toBe(7)
  expect(newTaskProbe.requests[0].nucleus).toBe('1H')
}

for (const mode of ['empty', 'capture-exception'] as const) {
  for (const locale of ['zh', 'en'] as const) {
    test(`${locale === 'zh' ? '中文' : 'English'} Web ${mode === 'empty' ? '真实空画布' : '捕获抛错'}：无重试且切稿不重取，显式新任务才用 B`, async () => {
      await runNoStructureCase(locale, mode)
    })
  }
}

test('Web 首次转换失败：保留原异常，切 B 后重试仍从原 KET 转出 A 并预测成功', async ({}, testInfo) => {
  test.setTimeout(240_000)
  const { page } = await launchApp()
  await installNmrProbe(page, '转换失败探针')
  await prepareMolecule(page, ETHANOL)
  const message = 'conversion failure'
  await page.evaluate((text) => {
    const ketcher = window.ketcher! as unknown as {
      formatterFactory: { create: (...args: unknown[]) => unknown }
    }
    const factory = ketcher.formatterFactory
    const original = factory.create
    let armed = true
    ;(window as unknown as { __restoreFormatter: () => void }).__restoreFormatter = () => {
      factory.create = original
    }
    factory.create = function (this: unknown, ...args: unknown[]) {
      if (armed && args[0] === 'mol') {
        armed = false
        throw new Error(text)
      }
      return original.apply(this, args)
    }
  }, message)
  await openNmr(page, '1H')
  const originalWindow = await onlyResultWindow(page)
  const originalId = await originalWindow.getAttribute('data-nmr-window-id')
  const error = originalWindow.getByTestId('nmr-error-text')
  await expect(error).toContainText(`Error: ${message}`, { timeout: 10_000 })
  await expect(originalWindow.locator('.nmr-loading-body small')).toHaveText(FAILED_HINT.zh)
  await expect(originalWindow.getByTestId('nmr-retry')).toBeVisible()
  const before = await readProbe(page)
  expect(before.requests, '转换失败发生在预测前').toHaveLength(0)
  expect(await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)).toBeNull()

  await page.evaluate(() => {
    ;(window as unknown as { __restoreFormatter: () => void }).__restoreFormatter()
  })
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepareMolecule(page, PHENOL)
  await originalWindow.getByTestId('nmr-retry').click()
  await expect(error).toHaveCount(0)
  const observed = await captureResult(originalWindow)
  const exported = await downloadSvg(page, originalWindow, 'conversion-failure-retry-observed.svg')
  const after = await readProbe(page)
  const windowIds = await page.locator('[data-nmr-window-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-nmr-window-id')))
  await saveArtifact('conversion-failure-01-observation.json', {
    originalId,
    windowIds,
    observed,
    export: cleanExport(exported),
    before,
    after,
    transport: await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null),
  })
  await testInfo.attach('conversion-failure-after.json', {
    body: JSON.stringify({ observed, after }, null, 2),
    contentType: 'application/json',
  })
  expect.soft(windowIds, '仍为原结果窗').toEqual([originalId])
  expect.soft(observed.nucleus).toBe('1H')
  expect.soft(observed.labels, '从原 KET 转出的仍是乙醇').toEqual(EXPECTED['1H'].ethanolLabels)
  expect.soft(observed.structure.atomCount).toBe(EXPECTED['1H'].ethanolAtoms)
  expect.soft(observed.structure.style.strokeWidths, '仍按发起时 A 选项').toContain('6px')
  expect.soft(observed.structure.style.fontSizes).toContain('22px')
  expect.soft(exported.atomCount).toBe(EXPECTED['1H'].ethanolAtoms)
  expect.soft(exported.peakLabels).toEqual(EXPECTED['1H'].ethanolLabels)
  expect.soft(exported.hasPpm).toBe(true)
  expect.soft(after.requests, '转换失败后重试只发生一次真实预测').toHaveLength(1)
  if (after.requests.length === 1) {
    expect.soft(after.requests[0].nucleus).toBe('1H')
    expect.soft(after.requests[0].atomCount, '预测输入仍是原 KET 的乙醇').toBe(3)
  }
  expect.soft(after.injected).toBe(0)
  expect(await page.evaluate(() => document.documentElement.dataset.nmrTransport ?? null)).toBe('worker')
})

test('English Web 已取得结构：单次预测失败显示可重试提示，原窗重试仍计算 A', async () => {
  test.setTimeout(180_000)
  const tag = 'English prediction failure'
  const { page } = await launchApp()
  await enterEnglish(page)
  await installNmrProbe(page, tag)
  await prepareMolecule(page, ETHANOL)
  await page.evaluate(() => {
    ;(window as unknown as { __nmrRetryProbe: ProbeState }).__nmrRetryProbe.armed = true
  })
  await openNmrForLocale(page, '1H', 'en')
  const result = await onlyResultWindow(page)
  const error = result.getByTestId('nmr-error-text')
  const hint = result.locator('.nmr-loading-body small')
  const retry = result.getByTestId('nmr-retry')
  await expect(error).toContainText(`Prediction failed: Error: ${tag}`, { timeout: 60_000 })
  await expect(hint).toHaveText(FAILED_HINT.en)
  await expect(retry).toBeVisible()
  await expect(retry).toHaveText('Retry')
  await expect.poll(async () => (await readProbe(page)).injected).toBe(1)
  const errorText = await error.innerText()
  const hintText = await hint.innerText()
  await saveArtifact('english-captured-failure-01-error.json', {
    windowId: await result.getAttribute('data-nmr-window-id'),
    errorText,
    hintText,
    retryText: await retry.innerText(),
  })

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepareMolecule(page, PHENOL)
  await retry.click()
  await expect(error).toHaveCount(0)
  const observed = await captureResult(result)
  const finalProbe = await readProbe(page)
  await saveArtifact('english-captured-failure-02-retry.json', { observed, probe: finalProbe })
  expect(observed.nucleus).toBe('1H')
  expect(observed.labels).toEqual(EXPECTED['1H'].ethanolLabels)
  expect(observed.structure.atomCount).toBe(EXPECTED['1H'].ethanolAtoms)
  expect(finalProbe.injected).toBe(1)
  expect(finalProbe.requests).toHaveLength(2)
  expect(finalProbe.requests[1].atomCount).toBe(3)
  expect(finalProbe.requests[1].structure).toBe(finalProbe.requests[0].structure)
})
