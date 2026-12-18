import { describe, expect, it } from 'vitest'
import { hasModalDialog, isComposingKeyboardEvent, isTextEditingField, shouldBlockCanvasCommand } from '../../packages/core/src/services/input/keyboardFocus'

function element(options: {
  cliparea?: boolean
  editable?: boolean
  modal?: boolean
  tag?: string
} = {}): Element {
  return {
    hasAttribute: (name: string) => name === 'data-cliparea' && options.cliparea === true,
    closest: (selector: string) => {
      if (selector.includes('contenteditable') && options.editable) return {}
      if (selector.includes('input') && options.tag === 'input') return {}
      if (selector.includes('textarea') && options.tag === 'textarea') return {}
      if (selector.includes('[aria-modal="true"]') && options.modal) return {}
      return null
    },
  } as unknown as Element
}

function root(modal: boolean): ParentNode {
  return { querySelector: () => modal ? {} : null } as unknown as ParentNode
}

describe('快捷键焦点判断', () => {
  it('识别 isComposing 与 229，但不把普通按键当作组字', () => {
    expect(isComposingKeyboardEvent({ isComposing: true, keyCode: 13 })).toBe(true)
    expect(isComposingKeyboardEvent({ isComposing: false, keyCode: 229 })).toBe(true)
    expect(isComposingKeyboardEvent({ isComposing: false, keyCode: 13 })).toBe(false)
  })

  it('区分用户文本输入和画布隐藏剪贴板输入框', () => {
    expect(isTextEditingField(element({ tag: 'input' }))).toBe(true)
    expect(isTextEditingField(element({ tag: 'textarea' }))).toBe(true)
    expect(isTextEditingField(element({ editable: true }))).toBe(true)
    expect(isTextEditingField(element({ tag: 'textarea', cliparea: true }))).toBe(false)
    expect(isTextEditingField(element())).toBe(false)
  })

  it('模态存在时即保护画布命令，包括菜单取得焦点的情形', () => {
    expect(hasModalDialog(root(true))).toBe(true)
    expect(hasModalDialog(root(false))).toBe(false)
    expect(shouldBlockCanvasCommand(element(), root(false))).toBe(false)
    expect(shouldBlockCanvasCommand(element({ modal: true }), root(true))).toBe(true)
    expect(shouldBlockCanvasCommand(element(), root(true))).toBe(true)
  })

  it('非模态浮窗和画布输入框不阻断画布命令，文本输入仍受保护', () => {
    expect(shouldBlockCanvasCommand(element({ tag: 'textarea', cliparea: true }), root(false))).toBe(false)
    expect(shouldBlockCanvasCommand(element(), root(false))).toBe(false)
    expect(shouldBlockCanvasCommand(element({ tag: 'input' }), root(false))).toBe(true)
  })
})
