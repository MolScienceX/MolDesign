import { usePackageMode } from '../../services/nmr/packageStatus'
import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeShellEvent } from '../../services/commands/shellEvents'
import { getPlatform } from '../../platform'
import { editorService } from '../../ketcher/editorService'
import { nmrMolfileFromKet } from '../../services/nmr/nmrService'
import { sessionLocale } from '../../../../../shared/i18n'
import type { NmrWindow } from './NmrWindow'

/** 只认捕获 KET 中真实的 molecule/rgroup 原子；解析异常留给后续转换报原来的错，不猜成空结构。 */
function hasCapturedAtoms(ket: string): boolean {
  try {
    const document = JSON.parse(ket) as { root?: { nodes?: unknown[] } } & Record<string, unknown>
    const nodes = document.root?.nodes
    if (!Array.isArray(nodes)) return true
    return nodes.some((entry) => {
      if (!entry || typeof entry !== 'object') return false
      const record = entry as Record<string, unknown>
      const referenced = typeof record.$ref === 'string' ? document[record.$ref] : undefined
      const node = typeof record.type === 'string'
        ? record
        : referenced && typeof referenced === 'object' ? referenced as Record<string, unknown> : undefined
      return (node?.type === 'molecule' || node?.type === 'rgroup')
        && Array.isArray(node.atoms) && node.atoms.length > 0
    })
  } catch {
    return true
  }
}

export function useNmrWindows() {
  const [windows, setWindows] = useState<NmrWindow[]>([])
  const [focused, setFocused] = useState<string | null>(null)
  const zIndex = useRef(0)
  const mode = usePackageMode()
  useEffect(() => {
    if (mode === 'revoked') { setWindows([]); setFocused(null) }
  }, [mode])

  useEffect(() => {
    function openEmbedded(nucleus: NmrWindow['nucleus'], source: NmrWindow['source'], editorOptions: Record<string, unknown>) {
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
        return [...current, { id: 'nmr-' + id, nucleus, source, editorOptions, x, y,
          w, h, minimized: false, maximized: false, z }]
      })
    }
    // B7-09B：桌面壳提供独立只读结果窗；Web 没有该服务，继续使用工作区内窗口。
    const native = getPlatform().nmrResults
    function open(nucleus: NmrWindow['nucleus'], structure: string | null) {
      // 同步边界：在第一个 await 之前快照发起时渲染选项；隐式结构再取原选区 KET。
      // 显式结构不读化学结构/选区；重试只复用这份窗口自己的输入。
      let source: NmrWindow['source']
      let editorOptions: Record<string, unknown> = {}
      try {
        editorOptions = { ...editorService.getOptions() }
      } catch {
        editorOptions = {}
      }
      if (structure !== null) {
        source = { kind: 'molfile', structure }
      } else {
        try {
          const ket = editorService.captureNmrKet()
          if (!hasCapturedAtoms(ket)) {
            openEmbedded(nucleus, {
              kind: 'capture-error',
              message: `Error: 结构解析失败（${nucleus} 预测）：未能从输入构建出任何原子，请检查结构是否为空或格式是否正确`,
            }, editorOptions)
            return
          }
          source = { kind: 'ket', ket }
        } catch (error) {
          // 两端都沿用工作区错误窗显示原异常；无重试，之后绝不回退读取另一张活动稿。
          openEmbedded(nucleus, { kind: 'capture-error', message: String(error) }, editorOptions)
          return
        }
      }
      if (!native) {
        openEmbedded(nucleus, source, editorOptions)
        return
      }
      const locale = sessionLocale()
      void (async () => {
        let snapshot: string
        if (source.kind === 'molfile') {
          snapshot = source.structure
        } else {
          try {
            snapshot = await nmrMolfileFromKet(source.ket)
          } catch (error) {
            // 预转换失败保留原 KET、首次异常；只由用户重试后才再转换，不读活动稿。
            openEmbedded(nucleus, { kind: 'conversion-error', ket: source.ket, message: String(error) }, editorOptions)
            return
          }
        }
        try {
          await native.open({ nucleus, structure: snapshot, options: editorOptions, locale })
        } catch {
          // 原生创建/加载失败：用同一份快照退回工作区的隔离框，不重读活动稿。
          openEmbedded(nucleus, { kind: 'molfile', structure: snapshot }, editorOptions)
        }
      })()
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
