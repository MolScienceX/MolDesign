import { useWindowReservation } from './useWindowReservation'
import { CaptionIcon, WindowBrand } from '../shell/TitleBar'
import { ResultPanel } from './ResultPanel'
import { predictSnapshot, type ViewData } from './resultTask'
import { useEffect, useRef, useState } from 'react'
import { nmrMolfileFromKet, type NmrProgressStage } from '../../services/nmr/nmrService'
import { nucleusLabel } from '../../services/nmr/nucleusLabel'
import type { Nucleus } from '../../services/nmr/nmrOperation'
import { resultMessage as message, useResultLocale } from './resultLanguage'

/** 每个窗口自己的不可变输入；KET 尚未转换，molfile 已由同一 KET 转换完成。 */
type NmrWindowInput =
  | { kind: 'ket'; ket: string }
  | { kind: 'molfile'; structure: string }
  | { kind: 'capture-error'; message: string }
  | { kind: 'conversion-error'; ket: string; message: string }

export interface NmrWindow {
  id: string
  nucleus: Nucleus
  /** 发起时定格；重试只复用此任务的输入，不再读活动画布。 */
  source: NmrWindowInput
  /** 发起请求时的渲染选项，原生窗、回退窗和 Web 窗都用同一份。 */
  editorOptions: Record<string, unknown>
  x: number
  y: number
  w: number
  h: number
  minimized: boolean
  maximized: boolean
  z: number
}

type State =
  | { status: 'plugin'; result: ViewData | null }
  | { status: 'loading'; stage: NmrProgressStage }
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
  const english = useResultLocale() === 'en'
  const [state, setState] = useState<State>({ status: 'loading', stage: 'loading-db' })
  const [attempt, setAttempt] = useState(0)
  const reservation = useWindowReservation(nmrWindow.id)
  const toolbar = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const converted = useRef<{ ket: string; structure: string } | null>(null)

  const legacy = index === 0

  useEffect(() => {
    if (reservation === 'pending') return
    if (reservation === 'failed') {
      setState({ status: 'error', message: 'MolSpect-NMR-offline' })
      return
    }
    const input = nmrWindow.source
    if (input.kind === 'capture-error') {
      setState({ status: 'error', message: input.message })
      return
    }
    if (input.kind === 'conversion-error' && attempt === 0) {
      setState({ status: 'error', message: input.message })
      return
    }
    let cancelled = false
    setState({ status: 'loading', stage: 'loading-db' })
    const work = (async () => {
      let source: string
      if (input.kind === 'molfile') {
        source = input.structure
      } else {
        const ket = input.ket
        if (converted.current?.ket === ket) {
          source = converted.current.structure
        } else {
          source = await nmrMolfileFromKet(ket)
          if (cancelled) return null
          converted.current = { ket, structure: source }
        }
      }
      if (cancelled) return null
      return predictSnapshot(nmrWindow.nucleus, source, nmrWindow.editorOptions)
    })()
    work.then(
      (prediction) => { if (!cancelled && prediction) setState({ status: 'plugin', result: prediction }) },
      (error) => { if (!cancelled) setState({ status: 'error', message: String(error) }) },
    )
    return () => {
      cancelled = true
    }
  }, [nmrWindow.id, nmrWindow.nucleus, nmrWindow.source, nmrWindow.editorOptions, attempt, reservation])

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

  const title = `${nucleusLabel(nmrWindow.nucleus)} NMR ${message('nmr.resultTitleSuffix', '预测')}`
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
      aria-label={title}
      data-nmr-window-id={nmrWindow.id}
      data-nmr-nucleus={nmrWindow.nucleus}
      data-testid={legacy ? 'nmr-modal' : `nmr-window-${nmrWindow.id}`}
      style={style}
      onPointerDown={() => onFocus(nmrWindow.id)}
    >
      <header className="nmr-titlebar" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}>
        <WindowBrand title={index > 0 ? `${title}（${index + 1}）` : title} />
        {state.status === 'plugin' && <span ref={toolbar} className="nmr-export-actions" />}
        <span className="nmr-window-controls window-controls">
          <button type="button" data-testid="nmr-minimize" title={nmrWindow.minimized ? (english ? 'Restore' : '还原') : message('shell.minimize', '最小化')} aria-label={nmrWindow.minimized ? (english ? 'Restore' : '还原') : message('shell.minimize', '最小化')} onClick={() => (nmrWindow.minimized ? onRestore(nmrWindow.id) : onMinimize(nmrWindow.id))}><CaptionIcon kind="minimize" /></button>
          <button type="button" data-testid="nmr-maximize" title={nmrWindow.maximized ? (english ? 'Restore' : '还原') : (english ? 'Maximize' : '最大化')} aria-label={nmrWindow.maximized ? (english ? 'Restore' : '还原') : (english ? 'Maximize' : '最大化')} onClick={() => (nmrWindow.maximized ? onRestore(nmrWindow.id) : onMaximize(nmrWindow.id))}><CaptionIcon kind="maximize" /></button>
          <button type="button" className="window-close" title={message('nmr.closeAction', '关闭')} aria-label={message('nmr.close', '关闭 NMR 预测')} onClick={() => onClose(nmrWindow.id)}><CaptionIcon kind="close" /></button>
        </span>
      </header>

      {state.status === 'plugin' ? <ResultPanel id={nmrWindow.id} toolbar={toolbar} minimized={nmrWindow.minimized}
        onEscape={() => onClose(nmrWindow.id)} onFocus={() => onFocus(nmrWindow.id)} result={state.result}
        replace={result => setState({ status: 'plugin', result })} /> : !nmrWindow.minimized && (
        state.status === 'loading' ? (
          <div className="nmr-loading-body">
            <span className="nmr-spinner" aria-hidden="true" />
            <p data-testid="nmr-loading-text">{message('nmr.loading', '分子谱学-核磁 (MolSpect-NMR) 本地版正在计算…')}</p>
            <button type="button" className="nmr-loading-close" onClick={() => onClose(nmrWindow.id)}>{message('shell.commandMenuCancel', '取消')}</button>
          </div>
        ) : (
          <div className="nmr-loading-body">
            <p className="nmr-error-text" data-testid="nmr-error-text">{message('nmr.failedPrefix', '预测失败：')}{state.message}</p>
            <small>{message(
              nmrWindow.source.kind === 'capture-error' ? 'nmr.noStructureHint' : 'nmr.failedHint',
              nmrWindow.source.kind === 'capture-error'
                ? '没有取到结构，请回到图稿选中分子后重新发起预测。'
                : '重试仍计算原来的分子。要算别的分子，请回到图稿重新发起预测。',
            )}</small>
            {nmrWindow.source.kind !== 'capture-error' && (
              <button type="button" className="nmr-loading-close" data-testid="nmr-retry" onClick={() => setAttempt((current) => current + 1)}>
                {message('nmr.retry', '重试')}
              </button>
            )}
          </div>
        )
      )}

    </section>
  )
}
