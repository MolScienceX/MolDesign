import { describe, expect, it } from 'vitest'
import { DocumentHistory } from '../../packages/core/src/services/document/documentHistory'

describe('统一文档历史', () => {
  it('按真实操作顺序混合撤销和重做结构、括号及呈现', () => {
    const history = new DocumentHistory()
    history.record('structure', '绘制键')
    history.record('brackets', '绘制括号', [], [{ id: 'b1' }])
    history.record('presentation', '修改颜色', { atoms: {} }, { atoms: { 0: 'red' } })
    expect(history.takeUndo()?.description).toBe('修改颜色')
    expect(history.takeUndo()?.description).toBe('绘制括号')
    expect(history.takeUndo()?.description).toBe('绘制键')
  })

  it('重做按相反顺序恢复，新操作会清空重做栈', () => {
    const history = new DocumentHistory()
    const first = history.record('structure', '绘制键')
    const second = history.record('presentation', '修改颜色')
    expect(history.takeUndo()).toEqual(second)
    history.completeUndo(second)
    expect(history.takeUndo()).toEqual(first)
    history.completeUndo(first)
    expect(history.takeRedo()).toEqual(first)
    history.completeRedo(first)
    expect(history.takeRedo()).toEqual(second)
    history.completeRedo(second)
    expect(history.takeUndo()).toEqual(second)
    history.completeUndo(second)
    history.record('brackets', '新括号')
    expect(history.redoLength).toBe(0)
  })

  it('保存点早于 dropUndoBelow 边界时保持不可达，直到重新标记保存', () => {
    const history = new DocumentHistory()
    history.record('presentation', '保存点')
    history.markSaved()
    const boundary = history.record('structure', '撤销边界')
    history.record('presentation', '后续呈现')
    history.dropUndoBelow(boundary.id)

    expect(history.undoLength).toBe(0)
    expect(history.atSavePoint).toBe(false)
    expect(history.takeUndo()).toBeUndefined()
    expect(history.atSavePoint).toBe(false)
    history.markSaved()
    expect(history.atSavePoint).toBe(true)
  })

  it('保存点恰为 dropUndoBelow 边界时仍位于保存点', () => {
    const history = new DocumentHistory()
    const boundary = history.record('structure', '撤销边界')
    history.markSaved()
    history.record('presentation', '后续呈现')
    history.dropUndoBelow(boundary.id)

    expect(history.undoLength).toBe(0)
    expect(history.atSavePoint).toBe(true)
  })

  it('dropUndoBelow、clearRedo 和 peek 只改变各自负责的栈', () => {
    const history = new DocumentHistory()
    const first = history.record('structure', '结构')
    const second = history.record('presentation', '呈现')

    expect(history.peekUndo()).toEqual(second)
    expect(history.undoLength).toBe(2)
    expect(history.redoLength).toBe(0)
    expect(history.takeUndo()).toEqual(second)
    history.completeUndo(second)
    expect(history.peekRedo()).toEqual(second)
    expect(history.undoLength).toBe(1)
    expect(history.redoLength).toBe(1)

    history.dropUndoBelow(first.id)
    expect(history.undoLength).toBe(0)
    expect(history.peekRedo()).toEqual(second)
    expect(history.atSavePoint).toBe(false)
    history.markSaved()
    history.clearRedo()
    expect(history.redoLength).toBe(0)
    expect(history.undoLength).toBe(0)
    expect(history.atSavePoint).toBe(true)
  })
})
