import type { Ketcher } from 'ketcher-core'

interface TransformHost {
  get(): Ketcher | null
  hasSelection(): boolean
  selectTool(name: 'select', opts: 'rectangle'): void
  setActiveTool(id: string): void
  currentToolId(): string
  onChange(handler: () => void): () => void
}

function requireEditor(host: TransformHost) {
  const editor = host.get()?.editor
  if (!editor) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  return editor
}

function guidance(message: string): void {
  window.dispatchEvent(new CustomEvent('moldesign:tool-error', { detail: message }))
}

// upstream-assumption: A-04
export function rotateSelection(host: TransformHost): boolean {
  if (!host.hasSelection()) {
    host.selectTool('select', 'rectangle')
    guidance('请先框选要旋转的结构或对象。')
    return false
  }
  host.selectTool('select', 'rectangle')
  host.setActiveTool('edit.rotate')
  requireEditor(host).rotateController.rerender()
  guidance('请拖动旋转手柄，Esc 取消。')
  const unsubscribe = host.onChange(() => {
    unsubscribe()
    if (host.currentToolId() === 'edit.rotate') {
      host.setActiveTool('select:rectangle')
      window.dispatchEvent(new Event('moldesign:tool-change'))
    }
  })
  window.dispatchEvent(new Event('moldesign:tool-change'))
  return true
}

export function flipSelection(host: TransformHost, direction: 'horizontal' | 'vertical'): boolean {
  if (!host.hasSelection()) {
    guidance('请先框选要翻转的结构或对象。')
    return false
  }
  const editor = requireEditor(host) as unknown as { tool: (name: string, direction: string) => unknown }
  editor.tool('rotate', direction)
  return true
}
