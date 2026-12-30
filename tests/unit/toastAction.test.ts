import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastStack } from '../../packages/core/src/components/shell/ToastStack'
import { message, setSessionLocale } from '../../shared/i18n'

type ActionProps = { className?: string; onClick?: () => void; children?: ReactNode }

function findAction(node: ReactNode): ReactElement<ActionProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findAction(child)
      if (found) return found
    }
    return null
  }
  if (!isValidElement(node)) return null
  const element = node as ReactElement<ActionProps>
  if (element.props.className === 'toast-action') return element
  return findAction(element.props.children)
}

afterEach(() => setSessionLocale('zh-CN'))

describe('占用提示动作', () => {
  it('提示动作渲染为有名称的独立按钮，点击只触发动作并关闭该条提示', () => {
    const onDismiss = vi.fn()
    const onActivate = vi.fn()
    const toast = { id: 7, level: 'error' as const, text: 'B.mold 正在另一个标签里编辑，不能覆盖。', action: { label: '切换到该标签', onActivate } }
    const html = renderToStaticMarkup(createElement(ToastStack, { messages: [toast], onDismiss }))
    expect(html).toMatch(/<button[^>]*type="button"[^>]*class="toast-action"[^>]*>切换到该标签<\/button>/)
    const action = findAction(ToastStack({ messages: [toast], onDismiss }))
    expect(action).not.toBeNull()
    action?.props.onClick?.()
    expect(onActivate).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledWith(7)
  })

  it('普通提示不出现切换动作，关闭按钮仍有可访问名称', () => {
    const html = renderToStaticMarkup(createElement(ToastStack, {
      messages: [{ id: 1, level: 'info', text: '普通提示' }],
      onDismiss: vi.fn(),
    }))
    expect(html).not.toContain('toast-action')
    expect(html).toContain('aria-label="关闭提示"')
  })

  it('中英文正文模板与切换按钮名称同步，按钮名称使用当前语言', () => {
    expect(message('document.targetOccupied').replace('{name}', 'B.mold'))
      .toBe('B.mold 正在另一个标签里编辑，不能覆盖。请先关闭那个标签，或换一个文件名。')
    expect(message('document.targetOccupied.switch')).toBe('切换到该标签')
    setSessionLocale('en')
    expect(message('document.targetOccupied').replace('{name}', 'B.mold'))
      .toBe('B.mold is being edited in another tab and cannot be overwritten. Close that tab first, or choose a different file name.')
    expect(message('document.targetOccupied.switch')).toBe('Switch to that tab')
    const html = renderToStaticMarkup(createElement(ToastStack, {
      messages: [{ id: 1, level: 'error', text: 'B.mold is being edited in another tab and cannot be overwritten.', action: { label: message('document.targetOccupied.switch'), onActivate: vi.fn() } }],
      onDismiss: vi.fn(),
    }))
    expect(html).toContain('class="toast-action"')
    expect(html).toContain('>Switch to that tab</button>')
  })
})
