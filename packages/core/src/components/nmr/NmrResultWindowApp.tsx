import { useEffect, useRef, useState } from 'react'
import { NmrResultView } from './NmrResultView'
import { captureNmrStructureSvg } from './captureStructureSvg'
import type { NmrResultWindowApi, NmrResultWindowInit } from './nmrResultWindowApi'
import { acquireNmrLease, predictNmr, releaseNmrLease, type NmrProgressStage } from '../../services/nmr/nmrService'
import { composeNmrPngBase64, composeNmrSvg, formatPeakTable, nmrExportBaseName } from '../../services/nmr/nmrExport'
import { nucleusLabel } from '../../services/nmr/nucleusLabel'
import { message, setSessionLocale } from '../../../../../shared/i18n'
import type { NmrPrediction } from '../../services/nmr/src'

type State =
  | { status: 'loading'; stage: NmrProgressStage }
  | { status: 'ready'; prediction: NmrPrediction }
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
  const [init, setInit] = useState<NmrResultWindowInit | null>(null)
  const [initError, setInitError] = useState<string | null>(null)
  const [state, setState] = useState<State>({ status: 'loading', stage: 'loading-db' })
  const [attempt, setAttempt] = useState(0)
  const [licenseOpen, setLicenseOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ level: 'status' | 'error'; text: string } | null>(null)
  const structureRef = useRef<HTMLDivElement>(null)
  const leaseId = useRef(`nmr-result-${crypto.randomUUID()}`)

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
    if (!init) return
    if (init.failPrediction) {
      setState({ status: 'error', message: 'diagnostic prediction failure' })
      return
    }
    let cancelled = false
    let released = false
    acquireNmrLease(init.nucleus, leaseId.current)
    const releaseOnce = () => {
      if (!released) {
        released = true
        releaseNmrLease(init.nucleus, leaseId.current)
      }
    }
    setState({ status: 'loading', stage: 'loading-db' })
    const work = predictNmr(init.nucleus, init.structure, (stage) => {
      if (!cancelled) setState({ status: 'loading', stage })
    })
    const releaseIfClosed = () => { if (cancelled) releaseOnce() }
    void work.then(releaseIfClosed, releaseIfClosed)
    work.then(
      (prediction) => { if (!cancelled) setState({ status: 'ready', prediction }) },
      (error) => { if (!cancelled) setState({ status: 'error', message: errorText(error) }) },
    )
    return () => {
      cancelled = true
      // 预测 settle 后再释放：关闭期间在途的谱库加载不留给别的窗口。
      void work.then(releaseIfClosed, releaseIfClosed)
    }
  }, [init, attempt])

  useEffect(() => {
    if (!exportOpen) return
    const outside = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.nmr-export-actions')) setExportOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [exportOpen])

  useEffect(() => {
    if (!statusMessage) return
    const timer = setTimeout(() => setStatusMessage(null), 5000)
    return () => clearTimeout(timer)
  }, [statusMessage])

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (exportOpen) {
        setExportOpen(false)
        document.querySelector<HTMLElement>('[data-testid="nmr-export-toggle"]')?.focus()
        return
      }
      void api.close()
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [api, exportOpen])

  const runCopyPeaks = async () => {
    if (state.status !== 'ready') return
    setStatusMessage(null)
    try {
      await api.copyText(formatPeakTable(state.prediction))
      setStatusMessage({ level: 'status', text: message('nmr.copied', '峰表已复制到剪贴板，可直接粘贴到表格软件。') })
    } catch (error) {
      setStatusMessage({ level: 'error', text: errorText(error) })
    }
  }

  const runExport = async (kind: 'svg' | 'png') => {
    if (state.status !== 'ready') return
    setExportOpen(false)
    setStatusMessage(null)
    try {
      const filters = [{
        name: message(kind === 'svg' ? 'nmr.filterSvg' : 'nmr.filterPng', kind === 'svg' ? 'SVG 矢量图' : 'PNG 图片'),
        extensions: [kind],
      }]
      const target = await api.saveFile(`${nmrExportBaseName(state.prediction)}.${kind}`, filters)
      if (!target) return
      const structureSvg = captureNmrStructureSvg(structureRef.current)
      if (kind === 'svg') {
        await api.writeFile(target.path, composeNmrSvg(state.prediction, structureSvg), 'utf8')
      } else {
        await api.writeFile(target.path, await composeNmrPngBase64(state.prediction, structureSvg), 'base64')
      }
      setStatusMessage({ level: 'status', text: message('nmr.exported', '已导出 {format} 文件。').replace('{format}', kind.toUpperCase()) })
    } catch (error) {
      setStatusMessage({ level: 'error', text: errorText(error) })
    }
  }

  const nucleus = init?.nucleus
  const titleSuffix = message('nmr.resultTitleSuffix', '预测')
  const title = nucleus ? `${nucleusLabel(nucleus)} NMR ${titleSuffix}` : `NMR ${titleSuffix}`
  return (
    <div
      className="nmr-native-result"
      data-testid="nmr-modal"
      data-nmr-window-id={init ? `native-${init.windowId}` : 'native-pending'}
      data-nmr-nucleus={nucleus}
      data-nmr-render-bond-length={init?.options?.bondLength === undefined ? '' : String(init.options.bondLength)}
      aria-label={title}
    >
      <header className="nmr-native-toolbar">
        <strong data-testid="nmr-native-title">{title}</strong>
        {state.status === 'ready' && (
          <span className="nmr-export-actions">
            <button type="button" data-testid="nmr-copy-peaks" title={message('nmr.copyPeaksTitle', '复制峰表（制表符分隔）')} onClick={() => { void runCopyPeaks() }}>{message('nmr.copyPeaks', '复制峰表')}</button>
            <span className="nmr-export-menu">
              <button type="button" data-testid="nmr-export-toggle" aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)}>{message('nmr.export', '导出')} ▾</button>
              {exportOpen && (
                <span className="nmr-export-dropdown" role="menu">
                  <button type="button" data-testid="nmr-export-svg" title={message('nmr.exportSvg', '导出为 SVG 矢量图')} onClick={() => { void runExport('svg') }}>SVG</button>
                  <button type="button" data-testid="nmr-export-png" title={message('nmr.exportPng', '导出为 PNG 图片')} onClick={() => { void runExport('png') }}>PNG</button>
                </span>
              )}
            </span>
          </span>
        )}
      </header>
      <div className="nmr-native-body">
        {initError || state.status === 'error' ? (
          <div className="nmr-loading-body">
            <p className="nmr-error-text" data-testid="nmr-error-text">{message('nmr.failedPrefix', '预测失败：')}{initError ?? (state.status === 'error' ? state.message : '')}</p>
            <small>{message('nmr.failedHint', '可关闭本窗，回到主窗重新选择结构后再打开。')}</small>
            <button type="button" className="nmr-loading-close" onClick={() => { void api.close() }}>{message('nmr.closeAction', '关闭')}</button>
            {init && <button type="button" className="nmr-loading-close" data-testid="nmr-retry" onClick={() => setAttempt((current) => current + 1)}>{message('nmr.retry', '重试')}</button>}
          </div>
        ) : state.status === 'loading' || !init ? (
          <div className="nmr-loading-body">
            <span className="nmr-spinner" aria-hidden="true" />
            <p data-testid="nmr-loading-text">{message('nmr.loading', '分子谱学-核磁 (MolSpect-NMR) 本地版正在计算…')}</p>
            <button type="button" className="nmr-loading-close" onClick={() => { void api.close() }}>{message('nmr.closeAction', '关闭')}</button>
          </div>
        ) : (
          <NmrResultView prediction={state.prediction} structureRef={structureRef} licenseOpen={licenseOpen} setLicenseOpen={setLicenseOpen} editorOptions={init.options} />
        )}
      </div>
      {statusMessage && (
        <p className={statusMessage.level === 'error' ? 'nmr-export-message error' : 'nmr-export-message'} role="status" data-testid="nmr-export-message">{statusMessage.text}</p>
      )}
    </div>
  )
}
