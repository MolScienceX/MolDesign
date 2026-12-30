import { useWindowReservation } from './useWindowReservation'
import { ResultTitleBar } from '../shell/TitleBar'
import { ResultPanel } from './ResultPanel'
import { predictSnapshot, type ViewData } from './resultTask'
import { useEffect, useRef, useState } from 'react'
import type { NmrResultWindowApi, NmrResultWindowInit } from './nmrResultWindowApi'
import type { NmrProgressStage } from '../../services/nmr/nmrService'
import { nucleusLabel } from '../../services/nmr/nucleusLabel'
import { resultMessage as message, useResultLocale } from './resultLanguage'
import { setSessionLocale } from '../../../../../shared/i18n'

type State =
  | { status: 'plugin'; result: ViewData | null }
  | { status: 'loading'; stage: NmrProgressStage }
  | { status: 'error'; message: string }

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * B7-09B：独立只读核磁结果窗的渲染根。
 * 结构与核种来自打开瞬间的快照；窗口只做预测、查看、复制峰表和导出，
 * 没有文档打开/保存、Office 或安装通道。语言取主窗本次会话的生效语言。
 */
export function NmrResultWindowApp({ api }: { api: NmrResultWindowApi }) {
  useResultLocale()
  const [init, setInit] = useState<NmrResultWindowInit | null>(null)
  const [initError, setInitError] = useState<string | null>(null)
  const [state, setState] = useState<State>({ status: 'loading', stage: 'loading-db' })
  const [attempt, setAttempt] = useState(0)
  const reservation = useWindowReservation(init ? 'native-' + init.windowId : undefined, true)
  const toolbar = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    let cancelled = false
    void api.getInit().then((next) => {
      if (cancelled) return
      if (!next) {
        setInitError(message('nmr.initFailed', '无法读取结果窗参数'))
        return
      }
      // 在 setInit 之前切换会话语言，保证首帧渲染就是对应语言。
      if (next.locale) {
        setSessionLocale(next.locale)
        document.documentElement.lang = next.locale
      }
      setInit(next)
    }, (error) => {
      if (!cancelled) setInitError(errorText(error))
    })
    return () => { cancelled = true }
  }, [api])

  useEffect(() => {
    if (reservation === 'pending') return
    if (reservation === 'failed') {
      setState({ status: 'error', message: 'MolSpect-NMR-offline' })
      return
    }
    if (!init) return
    if (init.failPrediction && attempt === 0) {
      setState({ status: 'error', message: 'diagnostic prediction failure' })
      return
    }
    let cancelled = false
    setState({ status: 'loading', stage: 'loading-db' })
    const work = predictSnapshot(init.nucleus, init.structure, init.options)
    work.then(
      (prediction) => { if (!cancelled) setState({ status: 'plugin', result: prediction }) },
      (error) => { if (!cancelled) setState({ status: 'error', message: errorText(error) }) },
    )
    return () => {
      cancelled = true
    }
  }, [init, attempt, reservation])

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      void api.close()
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [api])

  const nucleus = init?.nucleus
  const titleSuffix = message('nmr.resultTitleSuffix', '预测')
  const title = nucleus ? `${nucleusLabel(nucleus)} NMR ${titleSuffix}` : `NMR ${titleSuffix}`
  return (
    <div
      role="dialog"
      className="nmr-native-result"
      data-testid="nmr-modal"
      data-nmr-window-id={init ? `native-${init.windowId}` : 'native-pending'}
      data-nmr-nucleus={nucleus}
      data-nmr-render-bond-length={init?.options?.bondLength === undefined ? '' : String(init.options.bondLength)}
      aria-label={title}
    >
      <ResultTitleBar title={title} titleId="nmr-native-title" api={api}>
        {state.status === 'plugin' && <span ref={toolbar} className="nmr-export-actions" />}
      </ResultTitleBar>
      <div className="nmr-native-body">
        {initError || state.status === 'error' ? (
          <div className="nmr-loading-body">
            <p className="nmr-error-text" data-testid="nmr-error-text">{message('nmr.failedPrefix', '预测失败：')}{initError ?? (state.status === 'error' ? state.message : '')}</p>
            <small>{init && !initError
              ? message('nmr.failedHint', '重试仍计算原来的分子。要算别的分子，请回到图稿重新发起预测。')
              : message('nmr.noStructureHint', '没有取到结构，请回到图稿选中分子后重新发起预测。')}</small>
            <button type="button" className="nmr-loading-close" onClick={() => { void api.close() }}>{message('nmr.closeAction', '关闭')}</button>
            {init && !initError && <button type="button" className="nmr-loading-close" data-testid="nmr-retry" onClick={() => setAttempt((current) => current + 1)}>{message('nmr.retry', '重试')}</button>}
          </div>
        ) : state.status === 'loading' || !init ? (
          <div className="nmr-loading-body">
            <span className="nmr-spinner" aria-hidden="true" />
            <p data-testid="nmr-loading-text">{message('nmr.loading', '分子谱学-核磁 (MolSpect-NMR) 本地版正在计算…')}</p>
            <button type="button" className="nmr-loading-close" onClick={() => { void api.close() }}>{message('nmr.closeAction', '关闭')}</button>
          </div>
        ) : (
          <ResultPanel native={api} id={'native-' + init.windowId} toolbar={toolbar}
            onEscape={() => void api.close()} result={state.result} replace={result => setState({ status: 'plugin', result })} />
        )}
      </div>
    </div>
  )
}
