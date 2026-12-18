import { useEffect, useRef, useState } from 'react'
import { NmrResultView } from './NmrResultView'
import { captureNmrStructureSvg } from './captureStructureSvg'
import { acquireNmrLease, captureNmrStructure, predictNmr, releaseNmrLease, type NmrProgressStage } from '../../services/nmr/nmrService'
import { nucleusLabel } from '../../services/nmr/nucleusLabel'
import { copyPeakTable, exportNmrPng, exportNmrSvg } from '../../services/nmr/nmrExport'
import type { NmrPrediction, Nucleus } from '../../services/nmr/src'

export interface NmrWindow {
  id: string
  nucleus: Nucleus
  /** nmr:open 先为 null，窗内捕获；open-structure 直接给快照。 */
  structure: string | null
  /** 原生结果窗创建失败时的回退：沿用发起请求时的渲染选项，不读后来的活动稿。 */
  editorOptions?: Record<string, unknown>
  x: number
  y: number
  w: number
  h: number
  minimized: boolean
  maximized: boolean
  z: number
}

type State =
  | { status: 'loading'; stage: NmrProgressStage }
  | { status: 'ready'; prediction: NmrPrediction }
  | { status: 'error'; message: string }

export function NmrWindow({ window: nmrWindow, index, onClose, onFocus, onGeometry, onMinimize, onMaximize, onRestore }: {
  window: NmrWindow
  index: number
  onClose: (id: string) => void
  onFocus: (id: string) => void
  onGeometry: (id: string, geometry: { x: number; y: number }) => void
  onMinimize: (id: string) => void
  onMaximize: (id: string) => void
  onRestore: (id: string) => void
}) {
  const [state, setState] = useState<State>({ status: 'loading', stage: 'loading-db' })
  const [attempt, setAttempt] = useState(0)
  const [licenseOpen, setLicenseOpen] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState<string | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const structureRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  const legacy = index === 0

  useEffect(() => {
    if (!exportOpen) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setExportOpen(false)
      document.querySelector<HTMLElement>(`[data-nmr-window-id="${nmrWindow.id}"] [data-testid="nmr-export-toggle"]`)?.focus()
    }
    const outside = (event: PointerEvent) => {
      if (!(event.target as Element).closest(`[data-nmr-window-id="${nmrWindow.id}"] .nmr-export-actions`)) setExportOpen(false)
    }
    document.addEventListener('keydown', close, true)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      document.removeEventListener('keydown', close, true)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [exportOpen, nmrWindow.id])

  useEffect(() => {
    let cancelled = false
    let released = false
    const leaseId = `${nmrWindow.id}:${attempt}`
    acquireNmrLease(nmrWindow.nucleus, leaseId)
    const releaseOnce = () => {
      if (!released) {
        released = true
        releaseNmrLease(nmrWindow.nucleus, leaseId)
      }
    }
    const setStageIfAlive = (next: NmrProgressStage) => {
      if (!cancelled) setState({ status: 'loading', stage: next })
    }
    setState({ status: 'loading', stage: 'loading-db' })
    const work = (async () => {
      const source = nmrWindow.structure ?? await captureNmrStructure()
      if (cancelled) return null
      return predictNmr(nmrWindow.nucleus, source, setStageIfAlive)
    })()
    const releaseIfClosed = () => { if (cancelled) releaseOnce() }
    void work.then(releaseIfClosed, releaseIfClosed)
    work.then(
      (prediction) => { if (!cancelled && prediction) setState({ status: 'ready', prediction }) },
      (error) => { if (!cancelled) setState({ status: 'error', message: String(error) }) },
    )
    return () => {
      cancelled = true
      // 不在这里直接 release：work settle 后由 releaseIfClosed 执行，releaseOnce 保证只一次。
      void work.then(releaseIfClosed, releaseIfClosed)
    }
  }, [nmrWindow.id, nmrWindow.nucleus, nmrWindow.structure, attempt])

  const runExport = async (kind: 'svg' | 'png') => {
    if (state.status !== 'ready' || nmrWindow.minimized) return
    setExportOpen(false)
    setExportError(null)
    setExportNotice(null)
    try {
      const structureSvg = captureNmrStructureSvg(structureRef.current)
      const saved = kind === 'svg' ? await exportNmrSvg(state.prediction, structureSvg) : await exportNmrPng(state.prediction, structureSvg)
      if (saved) setExportNotice(`已导出 ${kind.toUpperCase()} 文件。`)
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error))
    }
  }

  const runCopyPeaks = async () => {
    if (state.status !== 'ready') return
    setExportError(null)
    try {
      await copyPeakTable(state.prediction)
      setExportNotice('峰表已复制到剪贴板，可直接粘贴到表格软件。')
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error))
    }
  }

  const handlePointerDown = (event: React.PointerEvent) => {
    if (nmrWindow.maximized) return
    if ((event.target as Element).closest('button')) return
    const frame = event.currentTarget.parentElement!
    drag.current = { x: event.clientX, y: event.clientY, left: frame.offsetLeft, top: frame.offsetTop }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const handlePointerMove = (event: React.PointerEvent) => {
    if (!drag.current) return
    const next = { left: drag.current.left + event.clientX - drag.current.x, top: drag.current.top + event.clientY - drag.current.y }
    const frame = event.currentTarget.parentElement!
    next.left = Math.max(0, Math.min(next.left, window.innerWidth - frame.offsetWidth))
    next.top = Math.max(0, Math.min(next.top, window.innerHeight - frame.offsetHeight))
    onGeometry(nmrWindow.id, { x: next.left, y: next.top })
  }
  const handlePointerUp = () => { drag.current = null }

  const className = nmrWindow.maximized ? 'nmr-window maximized' : nmrWindow.minimized ? 'nmr-window minimized' : 'nmr-window'
  const width = `min(${nmrWindow.w}px, calc(100vw - 32px))`
  const left = `clamp(0px, ${nmrWindow.x}px, max(0px, calc(100vw - ${width} - 16px)))`
  const style = nmrWindow.maximized
    ? { zIndex: 100 + nmrWindow.z }
    : nmrWindow.minimized
      ? { left, top: nmrWindow.y, width, zIndex: 100 + nmrWindow.z }
      : { left, top: nmrWindow.y, width, height: nmrWindow.h, zIndex: 100 + nmrWindow.z }

  return (
    <section
      className={className}
      role="dialog"
      aria-modal="false"
      aria-label={`${nucleusLabel(nmrWindow.nucleus)} NMR 预测`}
      data-nmr-window-id={nmrWindow.id}
      data-nmr-nucleus={nmrWindow.nucleus}
      data-testid={legacy ? 'nmr-modal' : `nmr-window-${nmrWindow.id}`}
      style={style}
      onPointerDown={() => onFocus(nmrWindow.id)}
    >
      <header className="nmr-titlebar" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}>
        <strong>{nucleusLabel(nmrWindow.nucleus)} NMR 预测{index > 0 ? `（${index + 1}）` : ''}</strong>
        {state.status === 'ready' && (
          <span className="nmr-export-actions">
            <button type="button" data-testid="nmr-copy-peaks" title="复制峰表（制表符分隔）" onClick={() => { void runCopyPeaks() }}>复制峰表</button>
            <span className="nmr-export-menu">
              <button type="button" data-testid="nmr-export-toggle" aria-haspopup="menu" aria-expanded={exportOpen} disabled={nmrWindow.minimized} onClick={() => setExportOpen((open) => !open)}>导出 ▾</button>
              {exportOpen && (
                <span className="nmr-export-dropdown" role="menu">
                  <button type="button" data-testid="nmr-export-svg" title="导出为 SVG 矢量图" disabled={nmrWindow.minimized} onClick={() => { void runExport('svg') }}>SVG</button>
                  <button type="button" data-testid="nmr-export-png" title="导出为 PNG 图片" disabled={nmrWindow.minimized} onClick={() => { void runExport('png') }}>PNG</button>
                </span>
              )}
            </span>
          </span>
        )}
        <span className="nmr-window-controls">
          <button type="button" data-testid="nmr-minimize" title={nmrWindow.minimized ? '还原' : '最小化'} aria-label={nmrWindow.minimized ? '还原' : '最小化'} onClick={() => (nmrWindow.minimized ? onRestore(nmrWindow.id) : onMinimize(nmrWindow.id))}>—</button>
          <button type="button" data-testid="nmr-maximize" title={nmrWindow.maximized ? '还原' : '最大化'} aria-label={nmrWindow.maximized ? '还原' : '最大化'} onClick={() => (nmrWindow.maximized ? onRestore(nmrWindow.id) : onMaximize(nmrWindow.id))}>▢</button>
          <button type="button" title="关闭" aria-label="关闭 NMR 预测" onClick={() => onClose(nmrWindow.id)}>×</button>
        </span>
      </header>

      {!nmrWindow.minimized && (
        state.status === 'ready' ? (
          <NmrResultView prediction={state.prediction} structureRef={structureRef} licenseOpen={licenseOpen} setLicenseOpen={setLicenseOpen} editorOptions={nmrWindow.editorOptions} />
        ) : state.status === 'loading' ? (
          <div className="nmr-loading-body">
            <span className="nmr-spinner" aria-hidden="true" />
            <p data-testid="nmr-loading-text">分子谱学-核磁 (MolSpect-NMR) 本地版正在计算…</p>
            <button type="button" className="nmr-loading-close" onClick={() => onClose(nmrWindow.id)}>取消</button>
          </div>
        ) : (
          <div className="nmr-loading-body">
            <p className="nmr-error-text" data-testid="nmr-error-text">预测失败：{state.message}</p>
            <small>可先框选一个分子后重试，或在“结构检查”中确认结构是否合法。</small>
            <button type="button" className="nmr-loading-close" data-testid="nmr-retry" onClick={() => setAttempt((current) => current + 1)}>重试</button>
          </div>
        )
      )}

      {(exportError || exportNotice) && (
        <p className={exportError ? 'nmr-export-message error' : 'nmr-export-message'} role="status" data-testid="nmr-export-message">{exportError ?? exportNotice}</p>
      )}
    </section>
  )
}
