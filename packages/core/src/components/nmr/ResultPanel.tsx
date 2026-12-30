import { usePackageMode, unavailableReason } from '../../services/nmr/packageStatus'
import { officialPackage } from '../../services/nmr/nmrOperation'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { sameView, type ViewOutput, type ViewRequest } from '../../../../plugin-sdk/src'
import { resultMessage as message, useResultLocale, resultLocale } from './resultLanguage'
import { getPlatform } from '../../platform'
import { saveResultImage } from '../../services/nmr/nmrExport'
import { createResultShelf } from '../../../../../shared/transientResults'
import { openResultChannel } from './resultChannel'
import type { NmrResultWindowApi } from './nmrResultWindowApi'
import type { ViewData } from './resultTask'

// Crossing directly between opaque frames may omit pointerleave on the old frame.
let previousView: (() => void) | undefined
const shelf = createResultShelf<ViewData>()

interface Props {
  id: string
  result: ViewData | null
  replace(value: ViewData | null): void
  onEscape(): void
  onFocus?(): void
  toolbar: RefObject<HTMLSpanElement>
  native?: NmrResultWindowApi
  minimized?: boolean
}

async function save(kind: 'svg' | 'png', data: string, nucleus: string, native?: NmrResultWindowApi) {
  const filters = [{
    name: kind === 'svg' ? message('nmr.filterSvg', 'SVG 矢量图') : message('nmr.filterPng', 'PNG 图片'),
    extensions: [kind],
  }]
  const file = nucleus + '-NMR.' + kind
  const encoding = kind === 'svg' ? 'utf8' : 'base64'
  if (native) {
    const target = await native.saveFile(file, filters)
    if (!target) return false
    await native.writeFile(target.path, data, encoding)
  } else return saveResultImage(file, filters, encoding, async () => data)
  return true
}

export function ResultPanel(props: Props) {
  const { id, result, toolbar, native } = props
  const [ready, setReady] = useState(false)
  const [expired, setExpired] = useState(false)
  const [menu, setMenu] = useState(false)
  const [notice, setNotice] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  const actions = useRef(props)
  actions.current = props
  const busy = useRef(false)
  const run = useRef<(kind: ViewOutput) => Promise<void>>()
  const temporary = native ? native.temporary : getPlatform().nmrResults?.temporary
  const expires = useRef<number>()
  const permission = useRef(new AbortController())
  const locale = useResultLocale()
  const readOnly = usePackageMode() !== 'enabled'
  const visibility = useRef<(hidden: boolean) => void>()
  useEffect(() => { visibility.current?.(!!props.minimized) }, [props.minimized])
  const language = useRef<(next: string) => void>()
  useEffect(() => { language.current?.(locale) }, [locale])
  useEffect(() => {
    const controller = new AbortController()
    permission.current = controller
    return () => {
      controller.abort()
      if (expires.current) void temporary?.(id, 'discard').catch(() => {})
    }
  }, [id, temporary])
  useEffect(() => {
    if (!native || !notice) return
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [native, notice])
  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent) => {
      if (!toolbar.current?.contains(e.target as Node)) setMenu(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      setMenu(false)
      toolbar.current?.querySelector<HTMLButtonElement>('[data-testid="nmr-export-toggle"]')?.focus()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [menu, toolbar])
  useEffect(() => {
    const element = frame.current
    if (!element || !result) return
    const reserved = !!native || !!getPlatform().nmrResults
    const viewId = reserved ? id : crypto.randomUUID()
    let held = false
    const release = () => {
      if (!held) return
      held = false
      void officialPackage({ action: 'release', id: viewId }).catch(() => {})
    }
    const { port1, port2 } = new MessageChannel()
    let stage: 'loading' | 'connecting' | 'drawing' | 'ready' | 'closed' = 'loading'
    let packet: ViewRequest | undefined
    const channel = openResultChannel(result.snapshotId, id, result.source.packageVersion, value => {
      packet = value
      port1.postMessage(value)
    })
    const binding = channel.binding
    const clear = () => {
      if (stage === 'ready') port1.postMessage({ ...binding, kind: 'clear' })
    }
    // The host toolbar and other native windows can receive a pointer move
    // without dispatching a leave to an opaque child.
    const outside = (event: PointerEvent) => {
      if (event.target !== element && previousView === clear) {
        previousView = undefined
        clear()
      }
    }
    window.addEventListener('pointermove', outside, true)
    element.addEventListener('pointerleave', clear)
    window.addEventListener('pointerdown', clear, true)
    window.addEventListener('blur', clear)
    const close = () => {
      window.removeEventListener('pointermove', outside, true)
      element.removeEventListener('pointerleave', clear)
      window.removeEventListener('pointerdown', clear, true)
      window.removeEventListener('blur', clear)
      if (previousView === clear) previousView = undefined
      visibility.current = undefined
      stage = 'closed'
      release()
      clearTimeout(timer)
      channel.close()
      port1.close()
      port2.close()
      element.onload = null
      element.onerror = null
      run.current = undefined
      language.current = undefined
    }
    const fail = () => {
      if (stage === 'closed') return
      close()
      setMenu(false)
      setReady(false)
      expires.current ??= Date.now() + 600000
      const until = expires.current
      if (temporary) {
        void temporary(id, 'keep', JSON.stringify(result), until).then(answer => setExpired(answer !== 'kept'), () => setExpired(true))
      } else setExpired(!shelf.keep(id, result, permission.current.signal, until))
      actions.current.replace(null)
    }
    const timer = setTimeout(fail, 15000)
    port1.onmessageerror = fail
    port1.onmessage = ({ data }) => {
      if (stage === 'closed' || !sameView(binding, data)) return
      if (!('kind' in data) || Object.keys(data).length !== Object.keys(binding).length + 1) {
        if (stage === 'ready') channel.receive(data)
        return
      }
      if (stage === 'connecting' && data.kind === 'connected') {
        stage = 'drawing'
        const start = { ...binding, kind: 'start', locale: resultLocale(), result }
        if (new TextEncoder().encode(JSON.stringify(start)).length > 16 * 1024 * 1024) return fail()
        port1.postMessage(start)
      } else if (stage === 'drawing' && data.kind === 'ready') {
        stage = 'ready'
        clearTimeout(timer)
        setReady(true)
        visibility.current = hidden => port1.postMessage({ ...binding, kind: hidden ? 'hide' : 'show' })
        if (actions.current.minimized) visibility.current(true)
        language.current = next => port1.postMessage({ ...binding, kind: 'locale', locale: next })
        language.current(resultLocale())
      } else if (stage === 'ready') {
        if (data.kind === 'enter') {
          if (previousView !== clear) previousView?.()
          previousView = clear
        }
        if (data.kind === 'focus') { setMenu(false); actions.current.onFocus?.() }
        if (data.kind === 'escape') actions.current.onEscape()
        if (data.kind === 'failed') fail()
      }
    }
    const loaded = () => {
      if (stage !== 'loading' || !element.contentWindow) return fail()
      stage = 'connecting'
      element.contentWindow.postMessage(binding, '*', [port2])
    }
    element.onerror = fail
    void officialPackage({ action: 'acquire', kind: 'window', id: viewId }).then(({ page, viewUrl, version }) => {
      held = !reserved
      if (stage === 'closed') return release()
      if (version && version !== result.source.packageVersion) return fail()
      element.onload = loaded
      if (viewUrl && reserved) {
        element.removeAttribute('srcdoc')
        element.src = viewUrl
      } else if (page) element.srcdoc = page
      else fail()
    }).catch(fail)
    run.current = async kind => {
      if (busy.current || stage !== 'ready') return
      setMenu(false)
      busy.current = true
      setNotice('')
      let outcome = 'failed'
      const exportId = crypto.randomUUID()
      let accepted = false
      try {
        const claim = await officialPackage({ action: 'acquire', kind: 'export', id: exportId })
        accepted = true
        if (claim.version && claim.version !== result.source.packageVersion) throw new Error('Release changed')
        const content = await channel.request(kind)
        await officialPackage({ action: 'current', id: exportId })
        if (stage !== 'ready') return
        if (kind === 'table') {
          if (native) await native.copyText(content)
          else await getPlatform().clipboard.writeTextClipboard(content)
          setNotice(message('nmr.copied', '峰表已复制到剪贴板，可直接粘贴到表格软件。'))
        } else {
          if (!await save(kind, content, result.prediction.nucleus, native)) {
            outcome = 'cancelled'
            return
          }
          setNotice(message('nmr.exported', '已导出 {format} 文件。').replace('{format}', kind.toUpperCase()))
        }
        outcome = 'done'
      } catch (error) { setNotice(String(error)) }
      finally {
        if (accepted) await officialPackage({ action: 'release', id: exportId }).catch(() => {})
        busy.current = false
        if (stage === 'ready') port1.postMessage({ ...packet, outcome })
      }
    }
    return close
  }, [id, result, native, temporary])

  const reopen = async () => {
    const content = await temporary?.(id, 'take').catch(() => null)
    const saved = temporary ? (content && JSON.parse(content) as ViewData) : shelf.take(id)
    if (saved) actions.current.replace(saved)
    else setExpired(true)
  }
  if (!result) return <div className="nmr-loading-body" role="alert">
    {locale === 'en' ? 'Result view unavailable.' : '结果界面不可用。'}
    {expired ? (locale === 'en' ? 'Temporary result unavailable.' : '临时结果不可用。') :
      <button type="button" onClick={() => void reopen()}>{locale === 'en' ? 'Reopen result' : '重新打开结果'}</button>}
  </div>
  return <>
    {ready && toolbar.current && createPortal(<>
      <button type="button" data-testid="nmr-copy-peaks" disabled={readOnly} aria-description={unavailableReason(locale === 'en')} data-source={JSON.stringify(result.source)} title={message('nmr.copyPeaksTitle', '复制峰表（制表符分隔）')}
        onClick={() => void run.current?.('table')}>{message('nmr.copyPeaks', '复制峰表')}</button>
      <span className="nmr-export-menu">
        <button type="button" data-testid="nmr-export-toggle" aria-haspopup="menu" aria-expanded={menu}
          disabled={props.minimized || readOnly} title={unavailableReason(locale === 'en')} onClick={() => setMenu(!menu)}>{message('nmr.export', '导出')} ▾</button>
        {menu && !readOnly && <span className="nmr-export-dropdown" role="menu">
          {(['svg', 'png'] as const).map(kind => <button type="button" key={kind} data-testid={'nmr-export-' + kind}
            title={kind === 'svg' ? message('nmr.exportSvg', '导出为 SVG 矢量图') : message('nmr.exportPng', '导出为 PNG 图片')}
            onClick={() => void run.current?.(kind)}>{kind.toUpperCase()}</button>)}
        </span>}
      </span>
    </>, toolbar.current)}
    <iframe ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer" title="MolSpect-NMR-offline"
      allow="clipboard-read 'none'; clipboard-write 'none'; camera 'none'; microphone 'none'; geolocation 'none'"
      aria-hidden={props.minimized} tabIndex={props.minimized ? -1 : undefined}
      style={{ flex: props.minimized ? '0 0 0px' : 1, height: 0, minHeight: 0, width: '100%', border: 0 }} />
    {notice && <p role="status" className="nmr-export-message" data-testid="nmr-export-message">{notice}</p>}
  </>
}
