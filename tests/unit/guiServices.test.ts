import { describe, expect, it, vi } from 'vitest'
import { commandById, commandsForZone, menuGroups } from '../../packages/core/src/services/commands/commandRegistry'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { editorService } from '../../packages/core/src/ketcher/editorService'
import { getPlatform } from '../../packages/core/src/platform'
import { registerToolCommands } from '../../packages/core/src/services/commands/toolCatalog'
import { calculateStructBounds } from '../../packages/core/src/ketcher/editorAdapter'
import { buildMoldContainer, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { decodeOleContainer, encodeOleContainer } from '../../packages/core/src/services/office/oleContainer'

const fixedMtime = new Date(2026, 0, 1)

describe('GUI services', () => {
  it.each(['svg', 'png'])('图片命令 %s 进入时就读取发起稿，不等下一轮再找活动稿', async format => {
    const boundBefore = documentStore.boundEditorTabId
    documentStore.boundEditorTabId = documentStore.activeTabId
    const snapshot = vi.spyOn(editorService, 'getCanvasSnapshot').mockResolvedValue({
      scope: 'document', ket: '{}', dropped: 0,
      presentation: { overrides: documentStore.colorOverrides, highlights: [], brackets: [] },
    })
    vi.spyOn(editorService, 'captureCanvasSvg').mockResolvedValue('<svg/>')
    vi.spyOn(getPlatform().dialogs!, 'saveFileDialog').mockResolvedValue(null)
    try {
      const result = commandById('file.export.' + format).run()
      const started = snapshot.mock.calls.length
      await expect(result).resolves.toBe(false)
      expect(started).toBe(1)
    } finally {
      documentStore.boundEditorTabId = boundBefore
      vi.restoreAllMocks()
    }
  })

  it('generates menu and toolbar commands from one registry', () => {
    registerToolCommands()
    const save = commandById('file.save')
    expect(commandsForZone(1)).toContain(save)
    expect(menuGroups().find((group) => group.title === '文件')?.commands).toContain(save)
    expect(save.shortcut).toBe('Ctrl+S')
    expect(commandById('edit.copyOffice').menuPath).toEqual(['menu.edit', 'group.copy'])
  })

  it('calculates structure bounds for zoomToFit', () => {
    expect(calculateStructBounds([{ x: 2, y: 4 }, { x: -1, y: 8 }, { x: 6, y: -2 }]))
      .toEqual({ minX: -1, minY: -2, maxX: 6, maxY: 8 })
    expect(calculateStructBounds([])).toBeNull()
  })

  it('round-trips document style, color overrides and highlights', () => {
    const bytes = buildMoldContainer({
      ket: '{"root":{"nodes":[]}}',
      svg: '<svg />',
      style: { bondLength: 1.8, aromaticCircle: false },
      styling: { mol: 'mol0', atoms: { 2: '#1A73E8' }, bonds: { 3: '#E2001A' } },
      highlights: [{ atoms: [0, 1, 2], bonds: [0, 1], color: '#FFCDD2' }],
      meta: {
        documentId: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b',
        created: fixedMtime.toISOString(),
        appVersion: '1.0.0',
        ketcherVersion: '3.18.0',
        omitted: [],
      },
    })
    const parsed = parseMoldContainer(bytes)
    expect(parsed.style).toMatchObject({ bondLength: 1.8, aromaticCircle: false })
    expect(parsed.styling).toMatchObject({ atoms: { 2: '#1A73E8' }, bonds: { 3: '#E2001A' } })
    expect(parsed.highlights).toEqual([{ atoms: [0, 1, 2], bonds: [0, 1], color: '#FFCDD2', kind: 'glow' }])
    expect(parsed.manifest.extensions.style).toMatchObject({ bondLength: 1.8 })
  })

  it('keeps OLE container prefix compatible with legacy KET', () => {
    expect(decodeOleContainer(encodeOleContainer('base64-content'))).toBe('base64-content')
    expect(decodeOleContainer('moldesign-mold-base64/1\r\nbase64-content')).toBe('base64-content')
    expect(decodeOleContainer('{"root":{"nodes":[]}}')).toBeNull()
  })
})
