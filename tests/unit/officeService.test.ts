import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Atom, Bond, FormatterFactory, KetSerializer, RxnArrow, RxnArrowMode, Struct, Vec2, type Ketcher } from 'ketcher-core'

const mocks = vi.hoisted(() => ({
  editor: {
    get: vi.fn(),
    selection: vi.fn(() => ({ atoms: [1] })),
    hasSelection: vi.fn(() => true),
    deleteSelection: vi.fn(),
    getKet: vi.fn(),
    getCDX: vi.fn(),
    getCDXml: vi.fn(),
    getMolfile: vi.fn(),
    getMolfileFromKet: vi.fn(),
    getSmiles: vi.fn(),
    getSdf: vi.fn(),
    getRxn: vi.fn(),
    getRxnFromKet: vi.fn(),
    captureCanvasSvg: vi.fn(),
    copyInternal: vi.fn(),
    clearInternalClipboard: vi.fn(),
    setInternalClipboardFingerprint: vi.fn(),
    getSelectionKet: vi.fn(),
    getSelectionPresentation: vi.fn(),
    getCanvasSnapshot: vi.fn(),
    formatKet: vi.fn(),
    pasteKet: vi.fn(),
    hasInternalClipboard: vi.fn(),
    pasteInternal: vi.fn(),
  },
  readKetClipboard: vi.fn(),
  fingerprint: vi.fn(),
  readTextClipboard: vi.fn(),
  writeTextClipboard: vi.fn(),
  containsReaction: vi.fn(),
  generateMoleculeSvg: vi.fn(),
  copyToOffice: vi.fn(),
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: mocks.editor,
}))
vi.mock('../../packages/core/src/services/export/imageService', () => ({
  generateMoleculeSvg: mocks.generateMoleculeSvg,
}))
vi.mock('../../packages/core/src/services/document/documentService', () => ({
  documentService: { createOleDocumentContainer: vi.fn().mockResolvedValue('ole-container') },
}))

import { officeService } from '../../packages/core/src/services/office/officeService'
import { clearInternalClipboard, copyInternal, pasteInternal, pasteKet } from '../../packages/core/src/ketcher/editorClipboard'
import { setSelectedBrackets } from '../../packages/core/src/services/canvas/bracketSelection'
import { subscribeShellEvent } from '../../packages/core/src/services/commands/shellEvents'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { DocumentHistory } from '../../packages/core/src/services/document/documentHistory'
import { getPlatform } from '../../packages/core/src/platform'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
  getPlatform().clipboard.fingerprint = undefined
  mocks.fingerprint.mockResolvedValue('system-clipboard')
  mocks.editor.get.mockReturnValue({ containsReaction: mocks.containsReaction })
  mocks.editor.hasSelection.mockReturnValue(true)
  const ketForTest = () => {
    const struct = new Struct()
    if (mocks.containsReaction()) {
      struct.rxnArrows.add(new RxnArrow({ mode: RxnArrowMode.OpenAngle, pos: [new Vec2(0, 0), new Vec2(1, 0)] }))
    }
    return new KetSerializer().serialize(struct)
  }
  mocks.editor.getKet.mockImplementation(async () => ketForTest())
  mocks.editor.getSelectionKet.mockImplementation(async () => ketForTest())
  mocks.editor.getSelectionPresentation.mockResolvedValue(undefined)
  mocks.editor.getCanvasSnapshot.mockImplementation(async () => ({
    scope: 'document',
    ket: ketForTest(),
    presentation: { overrides: { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }, highlights: [], brackets: [] },
    dropped: 0,
  }))
  mocks.editor.formatKet.mockImplementation((_ket: string, format: string) => Promise.resolve(`${format}-content`))
  mocks.editor.getCDX.mockResolvedValue('cdx-content')
  mocks.editor.getCDXml.mockResolvedValue('cdxml-content')
  mocks.editor.getMolfile.mockImplementation(() => {
    if (mocks.containsReaction()) {
      return Promise.reject(new Error('The structure cannot be saved as *.MOL due to reaction arrows.'))
    }
    return Promise.resolve('mol-content')
  })
  mocks.editor.getMolfileFromKet.mockResolvedValue('mol-content')
  mocks.editor.getSmiles.mockResolvedValue('smiles-content')
  mocks.editor.getSdf.mockResolvedValue('sdf-content')
  mocks.editor.getRxn.mockResolvedValue('rxn-content')
  mocks.editor.getRxnFromKet.mockResolvedValue('rxn-content')
  mocks.editor.captureCanvasSvg.mockReturnValue('svg-content')
  mocks.generateMoleculeSvg.mockResolvedValue('svg-content')
  mocks.copyToOffice.mockResolvedValue('ole')
  mocks.editor.pasteKet.mockResolvedValue(true)
  mocks.editor.hasInternalClipboard.mockReturnValue(false)
  mocks.editor.pasteInternal.mockResolvedValue(true)
  mocks.readKetClipboard.mockResolvedValue('')
  mocks.readTextClipboard.mockResolvedValue('')
  vi.stubGlobal('window', {
    desktopApi: {
      copyToOffice: mocks.copyToOffice,
      readKetClipboard: mocks.readKetClipboard,
      readTextClipboard: mocks.readTextClipboard,
      writeTextClipboard: mocks.writeTextClipboard,
    },
  })
})

afterEach(() => {
  for (const session of documentStore.editorSessions.list()) documentStore.editorSessions.dispose(session.tabId)
  documentStore.activeTabId = 'tab-1'
  documentStore.boundEditorTabId = null
  documentStore.documentId = null
  documentStore.revision = 0
  documentStore.history = new DocumentHistory()
  vi.unstubAllGlobals()
})

describe('officeService 复制格式', () => {
  function useSnapshot(atoms: number, bonds: number, reaction = false) {
    const struct = new Struct()
    for (let i = 0; i < atoms; i++) struct.atoms.add(new Atom({ label: 'C', pp: new Vec2(i, i % 2) }))
    for (let i = 0; i < bonds; i++) {
      const begin = i % atoms
      const end = (begin + 1 + Math.floor(i / atoms)) % atoms
      struct.bonds.add(new Bond({ begin, end, type: 1 }))
    }
    if (reaction) struct.rxnArrows.add(new RxnArrow({ mode: RxnArrowMode.OpenAngle, pos: [new Vec2(-2, 0), new Vec2(-1, 0)] }))
    const ket = new KetSerializer().serialize(struct)
    mocks.editor.getCanvasSnapshot.mockResolvedValueOnce({
      scope: 'document', ket, presentation: { highlights: [], brackets: [] },
    })
    return ket
  }

  it.each([
    [999, 999, 'v2000', 'sdf'],
    [1000, 998, 'v3000', 'sdfV3000'],
    [999, 1000, 'v3000', 'sdfV3000'],
    [1001, 1000, 'v3000', 'sdfV3000'],
  ])('复制 %i 原子、%i 键时，选择可完整容纳同一快照的 MOL 和 SDF', async (atoms, bonds, molFormat, sdfFormat) => {
    const ket = useSnapshot(atoms, bonds)
    mocks.editor.getMolfileFromKet.mockImplementationOnce(async (_ket, version) => version)

    await expect(officeService.copyToOffice()).resolves.toBe('ole')

    expect(mocks.editor.getMolfileFromKet).toHaveBeenCalledExactlyOnceWith(ket, molFormat)
    expect(mocks.copyToOffice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      Ket: ket, Mol: molFormat, Sdf: sdfFormat + '-content', Rxn: undefined, OleKet: 'ole-container',
    }))
  })

  it('单个反应组分的 V2000 计数溢出时改用完整的 V3000 RXN', async () => {
    const ket = useSnapshot(1000, 998, true)
    const overflowingRxn = '$RXN\n\nMolDesign\n\n  1  1\n' +
      '$MOL\n\nMolDesign\n\n1000998  0  0  0  0  0  0  0  0999 V2000\nM  END\n' +
      '$MOL\n\nMolDesign\n\n  1  0  0  0  0  0  0  0  0  0999 V2000\nM  END\n'
    mocks.editor.getRxnFromKet.mockResolvedValueOnce(overflowingRxn).mockResolvedValue('$RXN V3000')

    await expect(officeService.copyToOffice()).resolves.toBe('ole')

    expect(mocks.editor.getRxnFromKet.mock.calls).toEqual([[ket], [ket, 'v3000']])
    expect(mocks.copyToOffice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      Ket: ket, Mol: undefined, Sdf: undefined, Rxn: '$RXN V3000', OleKet: 'ole-container',
    }))
  })

  it('保留总数超限但各组分能以 V2000 表达的 RXN', async () => {
    const ket = useSnapshot(1200, 1198, true)
    const ctab = '$MOL\n\nMolDesign\n\n600599  0  0  0  0  0  0  0  0999 V2000\nM  END\n'
    const rxn = '$RXN\n\nMolDesign\n\n  1  1\n' + ctab + ctab
    mocks.editor.getRxnFromKet.mockResolvedValueOnce(rxn)

    await expect(officeService.copyToOffice()).resolves.toBe('ole')

    expect(mocks.editor.getRxnFromKet).toHaveBeenCalledExactlyOnceWith(ket)
    expect(mocks.copyToOffice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ Rxn: rxn }))
  })

  it('反应结构跳过 MOL、SMILES 和 SDF，复制 RXN 而不受上游 MOL 抛错影响', async () => {
    mocks.containsReaction.mockReturnValue(true)

    await expect(officeService.copyToOffice()).resolves.toBe('ole')

    expect(mocks.editor.getMolfile).not.toHaveBeenCalled()
    expect(mocks.editor.getSmiles).not.toHaveBeenCalled()
    expect(mocks.editor.getSdf).not.toHaveBeenCalled()
    expect(mocks.copyToOffice).toHaveBeenCalledWith(expect.objectContaining({
      Ket: expect.stringMatching(/"type":\s*"arrow"/),
      Mol: undefined,
      Smiles: undefined,
      Sdf: undefined,
      Rxn: 'rxn-content',
    }))
  })

  it('复制等待期间切换编辑器不会删除后一个标签的选区', async () => {
    let finish!: (result: string) => void
    mocks.copyToOffice.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const cutting = officeService.cutSelection()
    await vi.waitFor(() => expect(mocks.copyToOffice).toHaveBeenCalledOnce())
    mocks.editor.get.mockReturnValue({})
    finish('ole')
    expect(await cutting).toBe(false)
    expect(mocks.editor.deleteSelection).not.toHaveBeenCalled()
  })

  it('纯分子继续复制 MOL、SMILES 和 SDF', async () => {
    mocks.containsReaction.mockReturnValue(false)

    await expect(officeService.copyToOffice()).resolves.toBe('ole')

    expect(mocks.copyToOffice).toHaveBeenCalledWith(expect.objectContaining({
      Mol: 'mol-content',
      Smiles: 'smiles-content',
      Sdf: 'sdf-content',
      Rxn: undefined,
    }))
  })

  it('串行执行共享 Worker 的化学格式转换', async () => {
    let resolveCdx!: (value: string) => void
    mocks.editor.formatKet.mockImplementationOnce(() => new Promise<string>((resolve) => {
      resolveCdx = resolve
    }))

    const copying = officeService.copyToOffice()
    await vi.waitFor(() => expect(mocks.editor.formatKet).toHaveBeenCalledWith(expect.any(String), 'cdx'))
    expect(mocks.editor.formatKet).not.toHaveBeenCalledWith(expect.any(String), 'cdxml')
    resolveCdx('cdx-content')
    await expect(copying).resolves.toBe('ole')
    expect(mocks.editor.formatKet).toHaveBeenCalledWith(expect.any(String), 'cdxml')
  })

})

describe('Office 复制结果唯一收口（B01）', () => {
  function collect() {
    const seen: string[] = []
    const unsubscribe = subscribeShellEvent('office:copy-result', (payload) => seen.push(payload.result))
    return { seen, unsubscribe }
  }

  it('OLE 成功路径只发射一次 ole', async () => {
    mocks.containsReaction.mockReturnValue(false)
    mocks.copyToOffice.mockResolvedValue('ole')
    const { seen, unsubscribe } = collect()
    try {
      await expect(officeService.copyToOffice()).resolves.toBe('ole')
      expect(seen).toEqual(['ole'])
    } finally {
      unsubscribe()
    }
  })

  it('静态降级路径只发射一次 static', async () => {
    mocks.containsReaction.mockReturnValue(false)
    mocks.copyToOffice.mockResolvedValue('static')
    const { seen, unsubscribe } = collect()
    try {
      await expect(officeService.copyToOffice()).resolves.toBe('static')
      expect(seen).toEqual(['static'])
    } finally {
      unsubscribe()
    }
  })

  it('复制失败不发射成功事件', async () => {
    mocks.containsReaction.mockReturnValue(false)
    mocks.copyToOffice.mockRejectedValue(new Error('platform copy failed'))
    const { seen, unsubscribe } = collect()
    try {
      await expect(officeService.copyToOffice()).rejects.toThrow('platform copy failed')
      expect(seen).toEqual([])
    } finally {
      unsubscribe()
    }
  })

  it('退订后不再收到结果事件', async () => {
    mocks.containsReaction.mockReturnValue(false)
    mocks.copyToOffice.mockResolvedValue('static')
    const { seen, unsubscribe } = collect()
    unsubscribe()
    await officeService.copyToOffice()
    expect(seen).toEqual([])
  })

  it('慢格式转换先入队，系统剪贴板以最后一次复制为准', async () => {
    const conversion = deferred<string>()
    const first = vi.fn(() => conversion.promise)
    const second = vi.fn(() => 'N')
    const copyingA = officeService.copySelectionText(first, 'smiles')
    await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
    const copyingB = officeService.copySelectionText(second, 'smiles')
    expect(second).not.toHaveBeenCalled()
    expect(mocks.writeTextClipboard).not.toHaveBeenCalled()
    conversion.resolve('CCO')
    await Promise.all([copyingA, copyingB])
    expect(mocks.writeTextClipboard.mock.calls).toEqual([['CCO'], ['N']])
  })

  it('旧格式转换期间文档变化时只写入新图稿', async () => {
    const conversion = deferred<string>()
    const first = vi.fn(() => conversion.promise)
    const copyingA = officeService.copySelectionText(first, 'smiles')
    const cancelled = expect(copyingA).rejects.toThrow('文档或选区已更改')
    await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
    documentStore.revision += 1
    const copyingB = officeService.copySelectionText(() => 'N', 'smiles')
    conversion.resolve('CCO')
    await Promise.all([cancelled, copyingB])
    expect(mocks.writeTextClipboard).toHaveBeenCalledExactlyOnceWith('N')
  })

  it('SMILES 文本复制成功只发射一次 smiles', async () => {
    const { seen, unsubscribe } = collect()
    try {
      await officeService.copySelectionText(() => 'CCO', 'smiles')
      expect(seen).toEqual(['smiles'])
    } finally {
      unsubscribe()
    }
  })

  it('应用内结构复制成功只发射一次 internal', async () => {
    const { seen, unsubscribe } = collect()
    try {
      const { commandById } = await import('../../packages/core/src/services/commands/commandRegistry')
      await commandById('edit.copy').run()
      expect(mocks.editor.copyInternal).toHaveBeenCalledOnce()
      expect(seen).toEqual(['internal'])
    } finally {
      unsubscribe()
    }
  })
})

describe('异步粘贴目标（S01.2）', () => {
  function prepareStructurePaste(reading: Promise<string>) {
    const editor = { id: 'editor-a' }
    documentStore.activeTabId = 'tab-a'
    documentStore.boundEditorTabId = 'tab-a'
    documentStore.revision = 3
    documentStore.history = new DocumentHistory()
    documentStore.editorSessions.mount('tab-a', {
      ketcher: editor as never,
      container: {} as HTMLElement,
    })
    mocks.editor.get.mockReturnValue(editor)
    mocks.readKetClipboard.mockReturnValue(reading)
    vi.stubGlobal('document', { activeElement: null })
    return editor
  }

  function prepareTextPaste(reading: Promise<string>) {
    class MockHTMLElement {
      isConnected = true
      isContentEditable = false
      hasAttribute() { return false }
      focus = vi.fn()
    }
    class MockHTMLInputElement extends MockHTMLElement {}
    class MockHTMLTextAreaElement extends MockHTMLElement {}
    vi.stubGlobal('HTMLElement', MockHTMLElement)
    vi.stubGlobal('HTMLInputElement', MockHTMLInputElement)
    vi.stubGlobal('HTMLTextAreaElement', MockHTMLTextAreaElement)
    const input = new MockHTMLInputElement()
    const dom = {
      activeElement: input as unknown as HTMLElement,
      execCommand: vi.fn(() => true),
    }
    vi.stubGlobal('document', dom)
    mocks.readTextClipboard.mockReturnValue(reading)
    return { input, dom, MockHTMLInputElement }
  }

  it('读取到一致指纹时使用应用内片段', async () => {
    prepareStructurePaste(Promise.resolve('ket-a'))
    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.editor.hasInternalClipboard.mockReturnValue(true)

    await expect(officeService.paste()).resolves.toBe(true)
    expect(mocks.editor.hasInternalClipboard).toHaveBeenCalledExactlyOnceWith('system-clipboard')
    expect(mocks.editor.pasteInternal).toHaveBeenCalledOnce()
    expect(mocks.readKetClipboard).not.toHaveBeenCalled()
  })

  it('指纹不一致时清除内部片段，再读取系统 KET', async () => {
    prepareStructurePaste(Promise.resolve('external-ket'))
    getPlatform().clipboard.fingerprint = mocks.fingerprint

    await expect(officeService.paste()).resolves.toBe(true)
    expect(mocks.editor.clearInternalClipboard).toHaveBeenCalledBefore(mocks.readKetClipboard)
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()
    expect(mocks.editor.pasteKet).toHaveBeenCalledExactlyOnceWith('external-ket', expect.any(Function))
  })

  it('无外部 KET 时只在支持指纹的平台尝试结构文本', async () => {
    prepareStructurePaste(Promise.resolve(''))
    mocks.readTextClipboard.mockResolvedValue('c1ccccc1')
    await expect(officeService.paste()).rejects.toThrow('剪贴板中没有可粘贴的结构。')
    expect(mocks.readTextClipboard).not.toHaveBeenCalled()

    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.readTextClipboard.mockResolvedValueOnce('  ')
    await expect(officeService.paste()).rejects.toThrow('剪贴板中没有可粘贴的结构。')
    await expect(officeService.paste()).resolves.toBe(true)
    expect(mocks.editor.pasteKet).toHaveBeenCalledExactlyOnceWith('c1ccccc1', expect.any(Function))
  })

  it('指纹读取失败时不误用已有内部结构', async () => {
    prepareStructurePaste(Promise.resolve('external-ket'))
    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.fingerprint.mockRejectedValueOnce(new Error('系统剪贴板不可读'))
    mocks.editor.hasInternalClipboard.mockReturnValue(true)

    await expect(officeService.paste()).rejects.toThrow('系统剪贴板不可读')
    expect(mocks.editor.clearInternalClipboard).toHaveBeenCalledOnce()
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()
    expect(mocks.readKetClipboard).not.toHaveBeenCalled()
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it('系统结构读取失败时保持内部片段失效，不执行粘贴', async () => {
    prepareStructurePaste(Promise.resolve(''))
    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.readKetClipboard.mockRejectedValueOnce(new Error('读取 KET 失败'))

    await expect(officeService.paste()).rejects.toThrow('读取 KET 失败')
    expect(mocks.editor.clearInternalClipboard).toHaveBeenCalledOnce()
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it.each(['切换', '关闭'])('等待指纹时%s标签不会写入画布', async (action) => {
    const reading = deferred<string>()
    prepareStructurePaste(Promise.resolve('external-ket'))
    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.fingerprint.mockReturnValueOnce(reading.promise)
    mocks.editor.hasInternalClipboard.mockReturnValue(true)
    const pasting = officeService.paste()
    await vi.waitFor(() => expect(mocks.fingerprint).toHaveBeenCalledOnce())

    if (action === '切换') {
      documentStore.activeTabId = 'tab-b'
      documentStore.boundEditorTabId = 'tab-b'
      mocks.editor.get.mockReturnValue({ id: 'editor-b' })
    } else {
      documentStore.editorSessions.dispose('tab-a')
    }
    reading.resolve('system-clipboard')

    await expect(pasting).resolves.toBe(false)
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()
    expect(mocks.readKetClipboard).not.toHaveBeenCalled()
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it('原生复制写板后才记录指纹，失败时记录为无效', async () => {
    const writing = deferred<'ole'>()
    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.copyToOffice.mockReturnValueOnce(writing.promise)
    mocks.fingerprint.mockRejectedValueOnce(new Error('无法生成剪贴板指纹'))

    const copying = officeService.copyToOffice()
    await vi.waitFor(() => expect(mocks.copyToOffice).toHaveBeenCalledOnce())
    expect(mocks.fingerprint).not.toHaveBeenCalled()
    writing.resolve('ole')

    await expect(copying).resolves.toBe('ole')
    const { Ket } = mocks.copyToOffice.mock.calls[0][0]
    expect(mocks.fingerprint).toHaveBeenCalledExactlyOnceWith(Ket)
    expect(mocks.editor.setInternalClipboardFingerprint).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('系统 KET 无法确认属于本次 Office 复制时不绑定指纹', async () => {
    getPlatform().clipboard.fingerprint = mocks.fingerprint
    mocks.fingerprint.mockResolvedValueOnce(null)

    await expect(officeService.copyToOffice()).resolves.toBe('ole')
    const { Ket } = mocks.copyToOffice.mock.calls[0][0]
    expect(mocks.fingerprint).toHaveBeenCalledExactlyOnceWith(Ket)
    expect(mocks.editor.setInternalClipboardFingerprint).toHaveBeenCalledExactlyOnceWith(null)
  })

  it.each([false, true])('复制排队时切换标签废弃旧目标（内部剪贴板 %s）', async (internal) => {
    const write = deferred<void>()
    prepareStructurePaste(Promise.resolve('ket-a'))
    mocks.editor.hasInternalClipboard.mockReturnValue(internal)
    mocks.writeTextClipboard.mockReturnValueOnce(write.promise)
    const copying = officeService.copySelectionText(() => 'N')
    await vi.waitFor(() => expect(mocks.writeTextClipboard).toHaveBeenCalledWith('N'))
    const pasting = officeService.paste()
    expect(mocks.readKetClipboard).not.toHaveBeenCalled()
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()

    documentStore.activeTabId = 'tab-b'
    documentStore.boundEditorTabId = 'tab-b'
    mocks.editor.get.mockReturnValue({ id: 'editor-b' })
    write.resolve(undefined)

    await copying
    await expect(pasting).resolves.toBe(false)
    expect(mocks.readKetClipboard).not.toHaveBeenCalled()
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it('复制结束后将原会话守卫带入内部粘贴，等待解析时原标签关闭则过期', async () => {
    const write = deferred<void>()
    const parsed = deferred<void>()
    prepareStructurePaste(Promise.resolve(''))
    mocks.writeTextClipboard.mockReturnValueOnce(write.promise)
    mocks.editor.pasteInternal.mockImplementationOnce(async (current: () => boolean) => {
      expect(current()).toBe(true)
      await parsed.promise
      return current()
    })
    const copying = officeService.copySelectionText(() => 'N')
    const pasting = officeService.paste()
    expect(mocks.editor.pasteInternal).not.toHaveBeenCalled()
    mocks.editor.hasInternalClipboard.mockReturnValue(true)
    write.resolve(undefined)
    await copying
    await vi.waitFor(() => expect(mocks.editor.pasteInternal).toHaveBeenCalledOnce())
    documentStore.editorSessions.dispose('tab-a')
    parsed.resolve(undefined)
    await expect(pasting).resolves.toBe(false)
    expect(mocks.readKetClipboard).not.toHaveBeenCalled()
  })

  it('结构读取期间切到 B 后放弃旧粘贴', async () => {
    const clipboard = deferred<string>()
    prepareStructurePaste(clipboard.promise)
    const pasting = officeService.paste()
    await vi.waitFor(() => expect(mocks.readKetClipboard).toHaveBeenCalledOnce())

    documentStore.activeTabId = 'tab-b'
    documentStore.boundEditorTabId = 'tab-b'
    documentStore.revision = 8
    documentStore.history = new DocumentHistory()
    mocks.editor.get.mockReturnValue({ id: 'editor-b' })
    clipboard.resolve('ket-a')

    await expect(pasting).resolves.toBe(false)
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it('同 tabId 重挂后旧会话结果不能写入新实例', async () => {
    const clipboard = deferred<string>()
    prepareStructurePaste(clipboard.promise)
    const pasting = officeService.paste()
    await vi.waitFor(() => expect(mocks.readKetClipboard).toHaveBeenCalledOnce())

    documentStore.editorSessions.dispose('tab-a')
    const replacement = { id: 'editor-new' }
    documentStore.editorSessions.mount('tab-a', {
      ketcher: replacement as never,
      container: {} as HTMLElement,
    })
    mocks.editor.get.mockReturnValue(replacement)
    clipboard.resolve('ket-a')

    await expect(pasting).resolves.toBe(false)
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it('结构修订变化后放弃读取结果', async () => {
    const clipboard = deferred<string>()
    prepareStructurePaste(clipboard.promise)
    const pasting = officeService.paste()
    await vi.waitFor(() => expect(mocks.readKetClipboard).toHaveBeenCalledOnce())

    documentStore.revision += 1
    documentStore.editorSessions.bumpRevision('tab-a')
    clipboard.resolve('ket-a')

    await expect(pasting).resolves.toBe(false)
    expect(mocks.editor.pasteKet).not.toHaveBeenCalled()
  })

  it('原结构目标仍有效时只粘贴一次', async () => {
    prepareStructurePaste(Promise.resolve('ket-a'))

    await expect(officeService.paste()).resolves.toBe(true)
    expect(mocks.editor.pasteKet).toHaveBeenCalledExactlyOnceWith('ket-a', expect.any(Function))
  })

  it('复制为 OLE 时给同一未保存草稿分配首个文档 ID，仍执行排队粘贴', async () => {
    const write = deferred<void>()
    prepareStructurePaste(Promise.resolve(''))
    mocks.writeTextClipboard.mockReturnValueOnce(write.promise)
    mocks.editor.hasInternalClipboard.mockReturnValue(true)
    const copying = officeService.copySelectionText(() => 'N')
    const pasting = officeService.paste()
    documentStore.documentId = 'first-id'
    write.resolve(undefined)
    await copying
    await expect(pasting).resolves.toBe(true)
    expect(mocks.editor.pasteInternal).toHaveBeenCalledExactlyOnceWith(expect.any(Function))
  })

  it('片段解析结束后再次验证目标，过期时不提交画布或选区', async () => {
    const parsed = deferred<Struct>()
    const parse = vi.fn(() => parsed.promise)
    const formatter = vi.spyOn(FormatterFactory.prototype, 'create').mockReturnValueOnce({
      getStructureFromStringAsync: parse,
    } as unknown as ReturnType<FormatterFactory['create']>)
    const add = vi.fn()
    const select = vi.fn()
    const editor = { options: () => ({}), structToAddFragment: add, selection: select }
    const ketcher = { editor } as unknown as Ketcher
    try {
      const current = vi.fn(() => true)
      const pending = pasteKet(ketcher, new KetSerializer().serialize(new Struct()), current)
      expect(parse).toHaveBeenCalledOnce()
      current.mockReturnValue(false)
      parsed.resolve(new Struct())
      await expect(pending).resolves.toBe(false)
      expect(add).not.toHaveBeenCalled()
      expect(select).not.toHaveBeenCalled()
    } finally {
      formatter.mockRestore()
    }
  })

  it('文本读取期间焦点移动后不抢焦点也不插入', async () => {
    const clipboard = deferred<string>()
    const { input, dom, MockHTMLInputElement } = prepareTextPaste(clipboard.promise)
    const pasting = officeService.paste()
    await vi.waitFor(() => expect(mocks.readTextClipboard).toHaveBeenCalledOnce())

    dom.activeElement = new MockHTMLInputElement() as unknown as HTMLElement
    clipboard.resolve('late text')

    await expect(pasting).resolves.toBe(false)
    expect(input.focus).not.toHaveBeenCalled()
    expect(dom.execCommand).not.toHaveBeenCalled()
  })

  it('原文本元素卸载后放弃插入', async () => {
    const clipboard = deferred<string>()
    const { input, dom } = prepareTextPaste(clipboard.promise)
    const pasting = officeService.paste()
    await vi.waitFor(() => expect(mocks.readTextClipboard).toHaveBeenCalledOnce())

    input.isConnected = false
    clipboard.resolve('late text')

    await expect(pasting).resolves.toBe(false)
    expect(input.focus).not.toHaveBeenCalled()
    expect(dom.execCommand).not.toHaveBeenCalled()
  })

  it('文本读取失败保持原值和焦点', async () => {
    const { input, dom } = prepareTextPaste(Promise.reject(new Error('clipboard denied')))

    await expect(officeService.paste()).rejects.toThrow('clipboard denied')
    expect(input.focus).not.toHaveBeenCalled()
    expect(dom.execCommand).not.toHaveBeenCalled()
  })

  it('原文本目标仍有效时只插入一次且无需重新聚焦', async () => {
    const { input, dom } = prepareTextPaste(Promise.resolve('text'))

    await expect(officeService.paste()).resolves.toBe(true)
    expect(input.focus).not.toHaveBeenCalled()
    expect(dom.execCommand).toHaveBeenCalledExactlyOnceWith('insertText', false, 'text')
  })
})

describe('无选区保护与整图复制', () => {
  it('普通复制和剪切无选区时不写剪贴板或转换结构', async () => {
    mocks.editor.hasSelection.mockReturnValue(false)
    await expect(officeService.copyToOffice()).resolves.toBe(false)
    await expect(officeService.copyInternal()).resolves.toBe(false)
    await expect(officeService.copySelectionText(() => 'N')).resolves.toBe(false)
    await expect(officeService.copyImage()).resolves.toBe(false)
    await expect(officeService.cutSelection()).resolves.toBe(false)
    expect(mocks.editor.getCanvasSnapshot).not.toHaveBeenCalled()
    expect(mocks.editor.copyInternal).not.toHaveBeenCalled()
    expect(mocks.writeTextClipboard).not.toHaveBeenCalled()
    expect(mocks.copyToOffice).not.toHaveBeenCalled()
  })

  it('整图命令显式使用 document 来源并保留 Office 载荷', async () => {
    await expect(officeService.copyCanvas()).resolves.toBe('ole')
    expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledWith('document')
    expect(mocks.editor.copyInternal).toHaveBeenCalledWith(expect.any(Function), 'document')
    expect(mocks.copyToOffice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ Ket: expect.any(String), OleKet: 'ole-container' }))
  })

  it('Office 写板返回后再次验证目标，过期时不报告成功', async () => {
    const writing = deferred<'ole'>()
    mocks.copyToOffice.mockReturnValue(writing.promise)
    const copying = officeService.copyToOffice()
    await vi.waitFor(() => expect(mocks.copyToOffice).toHaveBeenCalledOnce())
    documentStore.activeTabId = 'other-tab'
    writing.resolve('ole')
    await expect(copying).rejects.toThrow('文档或选区已更改')
  })
})

it('只选一个括号只粘贴该括号的新副本，整图命令仍读取原稿', async () => {
  Object.assign(window, { dispatchEvent: vi.fn() })
  const struct = new Struct()
  struct.atoms.add(new Atom({ label: 'O', pp: new Vec2(1, 2) }))
  const ketcher = { editor: { struct: () => struct } } as unknown as Ketcher
  const host = {
    get: () => ketcher, hasSelection: () => false, selection: () => ({}),
    getKet: vi.fn(async () => new KetSerializer().serialize(struct)),
    getHighlights: () => [], setHighlights: vi.fn(),
  }
  const saved = { id: 'selected', kind: 'round' as const, x1: 2, x2: 4, y1: 1, y2: 7, angle: 32 }
  const access = {
    getBrackets: () => [saved, { ...saved, id: 'outside' }],
    getColorOverrides: () => ({ mol: 'mol0', atoms: {}, bonds: {} }),
    getHighlights: () => [],
    setColorOverrides: vi.fn(), addBracket: vi.fn(),
  }
  try {
    setSelectedBrackets([saved.id])
    await copyInternal(host, access, () => {})
    expect(host.getKet).not.toHaveBeenCalled()
    await expect(pasteInternal(host, access, () => true)).resolves.toBe(true)
    expect(access.addBracket).toHaveBeenCalledExactlyOnceWith({ ...saved, id: expect.any(String) })
    expect(access.addBracket.mock.calls[0][0].id).not.toBe(saved.id)
    expect(struct.atoms.size).toBe(1)
    expect(host.setHighlights).not.toHaveBeenCalled()
    await copyInternal(host, access, () => {}, 'document')
    expect(host.getKet).toHaveBeenCalledOnce()
  } finally {
    clearInternalClipboard()
    setSelectedBrackets([])
  }
})
