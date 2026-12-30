declare const __NMR_RELEASE_VERSION__: string
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { sameView, type TrialSource, type TrialGraphic, type ViewStart, type ViewBinding,
  type ViewRequest, type ViewLanguage, type ViewState, type ViewReceipt } from '../../plugin-sdk/src'
import type { NmrPrediction } from '../src/types'
import { NmrResultView } from './Result'
import { captureNmrStructureSvg, composeNmrSvg, formatPeakTable } from './content'

interface Result {
  prediction: Omit<NmrPrediction, 'displayMolfile'>
  graphic: TrialGraphic
  source: TrialSource
}

async function png(svg: string) {
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.width * 2
  canvas.height = image.height * 2
  const context = canvas.getContext('2d')
  if (!context) throw new Error('PNG unavailable')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png').split(',')[1]
}

function Page({ port, start }: { port: MessagePort; start: ViewStart<Result> }) {
  const structureRef = useRef<HTMLDivElement>(null)
  const [licenseOpen, setLicenseOpen] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [locale, setLocale] = useState(start.locale)
  const { prediction, graphic, source } = start.result
  useEffect(() => {
    const { version, packageVersion, task, windowId, grant } = start
    const binding = { version, packageVersion, task, windowId, grant }
    const event = (kind: string) => port.postMessage({ ...binding, kind })
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') event('escape') }
    const focus = () => event('focus')
    let inside = false
    const enter = () => {
      if (!inside) event('enter')
      inside = true
    }
    document.addEventListener('pointermove', enter, true)
    document.documentElement.addEventListener('pointerenter', enter)
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', focus)
    port.onmessage = async ({ data }: MessageEvent<ViewRequest | ViewLanguage | ViewReceipt | ViewState>) => {
      if (!sameView(binding, data)) return
      if (data.kind === 'clear') { inside = false; window.dispatchEvent(new Event('molspect-clear')); return }
      if (data.kind === 'hide' || data.kind === 'show') return setHidden(data.kind === 'hide')
      if (data.kind === 'locale') return setLocale(data.locale)
      if ('outcome' in data) {
        document.documentElement.dataset.lastOutcome = data.outcome
        return
      }
      try {
        if (data.kind === 'table') return port.postMessage({ ...data, content: formatPeakTable(prediction) })
        if (data.kind !== 'svg' && data.kind !== 'png') return
        const structure = captureNmrStructureSvg(structureRef.current)
        if (!structure) throw new Error('Structure unavailable')
        const svg = composeNmrSvg(prediction, source, structure)
        port.postMessage({ ...data, content: data.kind === 'svg' ? svg : await png(svg) })
      } catch { event('failed') }
    }
    if (structureRef.current?.querySelector('svg')) event('ready')
    return () => {
      document.removeEventListener('pointermove', enter, true)
      document.documentElement.removeEventListener('pointerenter', enter)
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', focus)
      port.onmessage = null
    }
  }, [port, start, source, prediction])
  document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN'
  if (hidden) return null
  return <NmrResultView key={locale} prediction={prediction} graphic={graphic} source={source}
    structureRef={structureRef} licenseOpen={licenseOpen} setLicenseOpen={setLicenseOpen} />
}

// The initial message contains no result. All data stays on the one port.
function connect(e: MessageEvent<ViewBinding>) {
  if (e.source !== parent || parent === self || e.ports.length !== 1 || e.data?.version !== 1) return
  window.removeEventListener('message', connect)
  const port = e.ports[0]
  port.onmessage = ({ data }: MessageEvent<ViewStart<Result>>) => {
    if (!sameView(e.data, data) || data.kind !== 'start' || data.result.graphic.snapshotId !== data.task ||
        data.packageVersion !== __NMR_RELEASE_VERSION__ || data.result.source.packageVersion !== data.packageVersion || data.result.graphic.version !== 1) return
    port.onmessage = null
    createRoot(document.getElementById('root')!).render(<Page port={port} start={data} />)
  }
  port.postMessage({ ...e.data, kind: 'connected' })
}
window.addEventListener('message', connect)
