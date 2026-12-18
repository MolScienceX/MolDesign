import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RxnArrow, RxnArrowMode, Vec2 } from 'ketcher-core'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  selectTool: vi.fn(),
  automapReaction: vi.fn(),
  commitReactionMapping: vi.fn(),
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: mocks,
}))

import { applyReactionMapping, startReactionMappingTool } from '../../packages/core/src/services/document/reactionMapping'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { DocumentHistory } from '../../packages/core/src/services/document/documentHistory'

function reactionEditor(arrows = 1) {
  return {
    editor: {
      struct: () => ({
        multitailArrows: { size: 0 },
        rxnArrows: {
          size: arrows,
          values: () => Array.from({ length: arrows }, () => new RxnArrow({
            mode: RxnArrowMode.OpenAngle,
            pos: [new Vec2(0, 0), new Vec2(1, 0)],
          })),
        },
      }),
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  const editor = reactionEditor()
  documentStore.activeTabId = 'tab-a'
  documentStore.boundEditorTabId = 'tab-a'
  documentStore.documentId = 'document-a'
  documentStore.revision = 2
  documentStore.history = new DocumentHistory()
  documentStore.editorSessions.mount('tab-a', { ketcher: editor as never, container: {} as HTMLElement })
  mocks.get.mockReturnValue(editor)
  mocks.automapReaction.mockResolvedValue('mapped-ket')
  vi.stubGlobal('window', { dispatchEvent: vi.fn() })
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

describe('反应原子映射', () => {
  it('单反应自动映射只提交一次结果', async () => {
    await expect(applyReactionMapping('keep')).resolves.toBe(true)
    expect(mocks.automapReaction).toHaveBeenCalledExactlyOnceWith('keep')
    expect(mocks.commitReactionMapping).toHaveBeenCalledExactlyOnceWith('mapped-ket')
  })

  it('无反应箭头拒绝且不调用自动映射', async () => {
    mocks.get.mockReturnValue(reactionEditor(0))
    await expect(applyReactionMapping('keep')).rejects.toThrow('请先绘制一条反应箭头')
    expect(mocks.automapReaction).not.toHaveBeenCalled()
  })

  it('多条反应要求先明确单条作用范围', async () => {
    mocks.get.mockReturnValue(reactionEditor(2))
    await expect(applyReactionMapping('keep')).rejects.toThrow('检测到多条反应')
    expect(mocks.automapReaction).not.toHaveBeenCalled()
  })

  it('等待期间切换标签后丢弃过期结果', async () => {
    let release!: (value: string) => void
    mocks.automapReaction.mockReturnValueOnce(new Promise<string>((resolve) => { release = resolve }))
    const applying = applyReactionMapping('keep')
    await vi.waitFor(() => expect(mocks.automapReaction).toHaveBeenCalledOnce())
    documentStore.activeTabId = 'tab-b'
    documentStore.boundEditorTabId = 'tab-b'
    mocks.get.mockReturnValue(reactionEditor())
    release('mapped-ket')

    await expect(applying).resolves.toBe(false)
    expect(mocks.commitReactionMapping).not.toHaveBeenCalled()
  })

  it('引擎读取失败会传出错误且不提交画布', async () => {
    mocks.automapReaction.mockRejectedValueOnce(new Error('离线映射失败'))
    await expect(applyReactionMapping('keep')).rejects.toThrow('离线映射失败')
    expect(mocks.commitReactionMapping).not.toHaveBeenCalled()
  })

  it('等待期间关闭原会话不提交画布', async () => {
    let finish!: (value: string) => void
    mocks.automapReaction.mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve }))
    const applying = applyReactionMapping('clear')
    documentStore.editorSessions.dispose('tab-a')
    finish('mapped-ket')
    await expect(applying).resolves.toBe(false)
    expect(mocks.commitReactionMapping).not.toHaveBeenCalled()
  })

  it('手动和取消工具只在单反应中启用', () => {
    expect(startReactionMappingTool('reactionmap')).toBe(true)
    expect(startReactionMappingTool('reactionunmap')).toBe(true)
    expect(mocks.selectTool).toHaveBeenNthCalledWith(1, 'reactionmap')
    expect(mocks.selectTool).toHaveBeenNthCalledWith(2, 'reactionunmap')
  })
})
