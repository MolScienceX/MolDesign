import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeShellEvent } from '../../services/commands/shellEvents'
import { getPlatform } from '../../platform'
import { editorService } from '../../ketcher/editorService'
import { nmrMolfileFromKet } from '../../services/nmr/nmrService'
import { sessionLocale } from '../../../../../shared/i18n'
import type { NmrWindow } from './NmrWindow'

export function useNmrWindows() {
  const [windows, setWindows] = useState<NmrWindow[]>([])
  const [focused, setFocused] = useState<string | null>(null)
  const zIndex = useRef(0)

  useEffect(() => {
    function openEmbedded(nucleus: NmrWindow['nucleus'], structure: string | null, editorOptions?: Record<string, unknown>) {
      const id = crypto.randomUUID()
      const z = ++zIndex.current
      setWindows((current) => {
        const workspace = document.querySelector('.shell-workspace')?.getBoundingClientRect()
        const canvas = document.querySelector('.canvas-region')?.getBoundingClientRect()
        const workspaceWidth = workspace?.width ?? window.innerWidth
        const workspaceHeight = workspace?.height ?? window.innerHeight
        const availableRight = canvas && workspace ? canvas.right - workspace.left : workspaceWidth
        const w = Math.max(300, Math.min(920, availableRight - 32))
        const h = Math.max(260, Math.min(640, workspaceHeight - 32))
        const cascade = (current.length % 6) * 28
        const x = Math.max(0, Math.min(availableRight - w - 16 + cascade, availableRight - w))
        const y = Math.max(0, Math.min(16 + cascade, workspaceHeight - h))
        return [...current, { id: 'nmr-' + id, nucleus, structure, editorOptions, x, y,
          w, h, minimized: false, maximized: false, z }]
      })
    }
    // B7-09B：桌面壳提供独立只读结果窗；Web 没有该服务，继续使用工作区内窗口。
    const native = getPlatform().nmrResults
    function open(nucleus: NmrWindow['nucleus'], structure: string | null) {
      if (!native) {
        openEmbedded(nucleus, structure)
        return
      }
      // 同步边界：在第一个 await 之前定格来源结构、当前样式与会话语言。
      // 此后切换标签、修改样式或转换变慢都不会把另一份图稿带进结果窗。
      let editorOptions: Record<string, unknown> = {}
      try {
        editorOptions = { ...editorService.getOptions() }
      } catch {
        editorOptions = {}
      }
      let sourceKet: string | null = null
      if (structure === null) {
        try {
          sourceKet = editorService.captureNmrKet()
        } catch {
          sourceKet = null
        }
        // 捕获失败：明确结束本次请求，不回退去读后来的活动稿。
        if (sourceKet === null) return
      }
      const locale = sessionLocale()
      void (async () => {
        const snapshot = structure ?? await nmrMolfileFromKet(sourceKet as string)
        try {
          await native.open({ nucleus, structure: snapshot, options: editorOptions, locale })
        } catch {
          // 原生创建/加载失败：用同一份快照退回工作区内窗口，不重读活动稿。
          openEmbedded(nucleus, snapshot, editorOptions)
        }
      })().catch(() => {
        // molfile 转换失败同样结束本次请求。
      })
    }
    const offOpen = subscribeShellEvent('nmr:open', ({ nucleus }) => open(nucleus, null))
    const offStructure = subscribeShellEvent('nmr:open-structure', ({ nucleus, structure }) => open(nucleus, structure))
    function clearFocus(event: PointerEvent) {
      if (!(event.target as Element | null)?.closest('.nmr-window')) setFocused(null)
    }
    document.addEventListener('pointerdown', clearFocus, true)
    return () => {
      offOpen()
      offStructure()
      document.removeEventListener('pointerdown', clearFocus, true)
    }
  }, [])

  const close = useCallback((id: string) => {
    setFocused((current) => current === id ? null : current)
    setWindows((current) => current.filter((item) => item.id !== id))
  }, [])
  const closeOnEscape = useCallback(() => {
    const id = focused ?? (windows.length === 1 ? windows[0].id : null)
    if (!id) return false
    close(id)
    return true
  }, [close, focused, windows])
  function update(id: string, changes: Partial<Pick<NmrWindow, 'x' | 'y' | 'minimized' | 'maximized' | 'z'>>) {
    setWindows((current) => current.map((item) => item.id === id ? { ...item, ...changes } : item))
  }
  return { windows, closeOnEscape, actions: {
    onClose: close,
    onFocus(id: string) { setFocused(id); update(id, { z: ++zIndex.current }) },
    onGeometry(id: string, geometry: { x: number; y: number }) { update(id, geometry) },
    onMinimize(id: string) { update(id, { minimized: true, maximized: false }) },
    onMaximize(id: string) { update(id, { minimized: false, maximized: true }) },
    onRestore(id: string) { update(id, { minimized: false, maximized: false }) },
  } }
}
