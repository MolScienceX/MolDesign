import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fixture } from '../../packages/core/src/ketcher/testFixtures'
type Ketcher = NonNullable<Window['ketcher']>
import { editorService } from '../../packages/core/src/ketcher/editorService'

const querySelector = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  querySelector.mockReset()
  vi.stubGlobal('window', {})
  vi.stubGlobal('document', { querySelector })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('MutationObserver', class {
    observe() {}
    disconnect() {}
  })
  editorService.init({
    id: '1',
    structService: { addKetcherId: vi.fn() },
    editor: {
      struct: () => ({
        texts: { size: 2 },
        simpleObjects: { size: 3 },
        images: { size: 4 },
        multitailArrows: { size: 5 },
      }),
    },
  } as unknown as Ketcher)
})

describe('editorService 上游兼容边界', () => {
  it('读取 molfile 无法完整表达的画布对象数量', () => {
    expect(editorService.getUnsupportedCanvasObjects()).toEqual({
      texts: 2,
      simpleObjects: 3,
      images: 4,
      multitailArrows: 5,
    })
  })

  it('绑定不同编辑器时依次重设共享结构服务实例编号', () => {
    const addKetcherId = vi.fn()
    const first = { id: '1', structService: { addKetcherId }, editor: { subscribe: vi.fn(() => 1), unsubscribe: vi.fn() } }
    const second = { id: '2', structService: { addKetcherId }, editor: { subscribe: vi.fn(() => 2), unsubscribe: vi.fn() } }

    editorService.init(first as unknown as Ketcher)
    editorService.init(second as unknown as Ketcher)

    expect(addKetcherId.mock.calls).toEqual([['1'], ['2']])
  })

  it('返回缺失的命令 testid，不阻塞其他入口', () => {
    querySelector.mockImplementation((selector: string) =>
      selector.includes('undo') || selector.includes('zoom-selector') ? {} : null,
    )

    expect(editorService.verifyEditorCommandSurface()).toEqual([
      'settings-button',
      'select-rectangle',
      'erase',
      'enhanced-stereo',
      'redo',
    ])
  })

  it('工具被上游拒收时保留高亮并报告错误', () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    editorService.init({
      id: '1',
      structService: { addKetcherId: vi.fn() },
      editor: {
        tool: vi.fn(() => null),
        subscribe: vi.fn(() => 1),
        unsubscribe: vi.fn(),
      },
    } as unknown as Ketcher, { querySelector: vi.fn(() => null) } as unknown as HTMLElement)

    editorService.selectTool('rotate')

    expect(editorService.currentToolId()).toBe('select:rectangle')
    expect(dispatchEvent).toHaveBeenCalledOnce()
  })

  it('有选区的原子工具等待确认时不重试或切换原工具', () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    const tool = vi.fn((name?: string) => name === 'atom' ? null : {})
    const selection = vi.fn((): { atoms: number[] } | null => null)
    editorService.init({
      id: '1',
      structService: { addKetcherId: vi.fn() },
      editor: { tool, selection, subscribe: vi.fn(() => 1), unsubscribe: vi.fn() },
    } as unknown as Ketcher, { querySelector: vi.fn(() => null) } as unknown as HTMLElement)
    editorService.selectTool('bond', { type: 2, stereo: 0 }, 'bond.double')
    selection.mockReturnValue({ atoms: [0, 1] })
    dispatchEvent.mockClear()

    editorService.selectTool('atom', { label: 'A', pseudo: 'A', type: 'gen' }, 'atom.A')

    expect(tool.mock.calls.filter(([name]) => name === 'atom')).toHaveLength(1)
    expect(tool).not.toHaveBeenCalledWith('select')
    expect(editorService.currentToolId()).toBe('bond.double')
    expect(editorService.currentToolState().opts).toEqual({ type: 2, stereo: 0 })
    expect(dispatchEvent).toHaveBeenCalledOnce()
  })

  it('真正失败后按原参数恢复真实工具', () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    const tool = vi.fn((name?: string) => name === 'rotate' ? null : {})
    editorService.init({
      id: '1',
      structService: { addKetcherId: vi.fn() },
      editor: { tool, selection: vi.fn(() => null), subscribe: vi.fn(() => 1), unsubscribe: vi.fn() },
    } as unknown as Ketcher, { querySelector: vi.fn(() => null) } as unknown as HTMLElement)
    editorService.selectTool('bond', { type: 2, stereo: 0 }, 'bond.double')
    dispatchEvent.mockClear()

    editorService.selectTool('rotate')

    expect(tool).toHaveBeenLastCalledWith('bond', { type: 2, stereo: 0 })
    expect(editorService.currentToolId()).toBe('bond.double')
    expect(dispatchEvent).toHaveBeenCalledOnce()
  })

  it('增强立体化学异步打开对话框时也保留选中状态', () => {
    querySelector.mockReturnValue(null)
    editorService.init({
      id: '1',
      structService: { addKetcherId: vi.fn() },
      editor: {
        tool: vi.fn(() => null),
        subscribe: vi.fn(() => 1),
        unsubscribe: vi.fn(),
      },
    } as unknown as Ketcher, { querySelector: vi.fn(() => null) } as unknown as HTMLElement)

    editorService.selectTool('enhancedStereo', undefined, 'reaction.enhancedStereo')

    expect(editorService.currentToolId()).toBe('reaction.enhancedStereo')
  })

  it('部分选区进入 structSelected 前补全反应和文本分组', async () => {
    const structSelected = vi.fn(() => fixture.empty())
    editorService.init({
      id: '1',
      structService: { addKetcherId: vi.fn() },
      editor: {
        selection: vi.fn(() => ({ atoms: [2], bonds: [4] })),
        structSelected,
        zoom: vi.fn(),
        subscribe: vi.fn(() => 1),
        unsubscribe: vi.fn(),
      },
    } as unknown as Ketcher, { querySelector: vi.fn(() => null) } as unknown as HTMLElement)

    await editorService.getSelectionKet()
    expect(structSelected).toHaveBeenCalledWith(expect.objectContaining({
      atoms: [2], bonds: [4], texts: [], rxnArrows: [], rxnPluses: [], multitailArrows: [],
    }), expect.any(Map), expect.any(Map))
  })
})
