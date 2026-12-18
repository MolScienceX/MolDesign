import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import dataLicense from '../../public/nmr-data/NMRShiftDB-DATA-LICENSE.txt?raw'
import { message } from '../../../../../shared/i18n'
import { convertRenderOptions, MolSerializer, RenderStruct } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { markNominalFont, writeNominalFontSizes } from '../../ketcher/nominalFont'
import { generateSpectrum, TIER_COLORS, type NmrPrediction, type NmrSignal } from '../../services/nmr/src'

function label(signal: NmrSignal, nucleus: '1H' | '13C'): string {
  return signal.delta === null ? '—' : signal.delta.toFixed(nucleus === '1H' ? 2 : 1)
}

function tooltip(signal: NmrSignal): string {
  const tier = signal.tier === 1 ? message('nmr.tierHigh', '高可信') : signal.tier === 2 ? message('nmr.tierMid', '中可信') : message('nmr.tierLow', '低可信')
  const delta = signal.delta === null ? message('nmr.noHit', '未命中') : `δ ${signal.delta} ppm`
  const layers = message('nmr.matchLayers', '{sphere} 层环境匹配').replace('{sphere}', String(signal.sphere))
  const samples = message('nmr.samples', '样本 n={n}').replace('{n}', String(signal.stat?.ncs ?? 0))
  return `${delta} · ${tier} · ${layers} · ${samples}${signal.labile ? ` · ${message('nmr.labile', '活泼氢，仅供参考')}` : ''}`
}

/** 只渲染结构、谱图与许可页脚；不负责窗口外框、标题栏、焦点、Esc 或导出。 */
export function NmrResultView({ prediction, structureRef, licenseOpen, setLicenseOpen, editorOptions }: {
  prediction: NmrPrediction
  structureRef: RefObject<HTMLDivElement>
  licenseOpen: boolean
  setLicenseOpen: (open: boolean) => void
  /** 独立结果窗没有编辑器：由打开它的主窗带入渲染选项，保持来源文档的绘制样式。 */
  editorOptions?: Record<string, unknown>
}) {
  const [highlighted, setHighlighted] = useState<readonly string[]>([])
  const [peakHover, setPeakHover] = useState(false)
  const [axisFontSize, setAxisFontSize] = useState(11)
  const spectrumRef = useRef<SVGSVGElement>(null)
  const licenseId = useId()
  const spectrum = useMemo(() => generateSpectrum(prediction.signals, { lineWidthHz: prediction.nucleus === '1H' ? 1 : 2.5 }), [prediction])
  const spectrumWidth = 820
  const spectrumHeight = 190
  // The viewBox scales to the window; compensate the text in user units so the
  // on-screen tick/ppm text stays close to 11 CSS px at narrow widths.
  useLayoutEffect(() => {
    const svg = spectrumRef.current
    if (!svg) return
    const update = () => {
      const scale = svg.getScreenCTM()?.a ?? 1
      setAxisFontSize(Math.min(30, Math.max(11, 11 / Math.max(scale, 0.01))))
    }
    const observer = new ResizeObserver(update)
    observer.observe(svg)
    update()
    return () => observer.disconnect()
  }, [])
  const xFor = (ppm: number) => ((spectrum.x[0] - ppm) / (spectrum.x[0] - spectrum.x[spectrum.x.length - 1])) * spectrumWidth
  const points = spectrum.x.map((x, index) => `${xFor(x)},${spectrumHeight - spectrum.y[index] * 160}`).join(' ')
  const peakPositions = [...new Set(prediction.signals.flatMap(signal => signal.delta === null ? [] : [signal.delta]))]
    .map(delta => ({ delta, x: xFor(delta) })).sort((a, b) => a.x - b.x)

  useEffect(() => {
    const host = structureRef.current
    if (!host) return
    const struct = new MolSerializer().deserialize(prediction.displayMolfile)
    const renderHost = document.createElement('div')
    renderHost.dataset.testid = 'ketcher-canvas'
    renderHost.style.cssText = 'width:880px;height:330px;position:fixed;left:-10000px;top:0;'
    document.body.appendChild(renderHost)
    const baseOptions = editorOptions ?? (() => {
      try {
        return { ...editorService.getOptions() }
      } catch {
        return {}
      }
    })()
    const converted = convertRenderOptions({ ...baseOptions, autoScale: true, cachePrefix: `nmr-${crypto.randomUUID()}`, needCache: false } as unknown as Parameters<typeof convertRenderOptions>[0])
    const nominalFont = markNominalFont(renderHost, converted)
    RenderStruct.render(renderHost, struct, { ...converted, lineWidth: converted.bondThicknessInPx })
    const svg = renderHost.querySelector('svg')
    if (!svg) throw new Error('无法渲染预测结构')
    if (nominalFont) writeNominalFontSizes(svg)
    host.replaceChildren(svg)
    renderHost.remove()
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', message('nmr.structureAria', 'NMR 预测结构'))
    const rootMatrix = svg.getCTM()?.inverse()
    const ns = 'http://www.w3.org/2000/svg'
    const atomTargets: { id: string; x: number; y: number }[] = []
    const labels: { element: SVGTextElement; group: SVGGElement; x: number; y: number }[] = []
    const moleculeBox = svg.getBBox()
    const atomBoxes = [...svg.querySelectorAll<SVGGraphicsElement>('[data-atom-id]')].flatMap(atom => {
      const matrix = atom.getCTM()
      if (!matrix || !rootMatrix) return []
      const box = atom.getBBox()
      const transform = rootMatrix.multiply(matrix)
      const a = new DOMPoint(box.x, box.y).matrixTransform(transform)
      const b = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(transform)
      return [{ x: a.x - 3, y: a.y - 3, width: b.x - a.x + 6, height: b.y - a.y + 6 }]
    })
    for (const signal of prediction.signals) {
      for (const atomIndex of signal.atomIndices) {
        const atom = svg.querySelector<SVGGraphicsElement>(`[data-atom-id="${atomIndex}"]`)
        if (!atom || !rootMatrix) continue
        const box = atom.getBBox()
        const matrix = atom.getCTM()
        if (!matrix) continue
        const center = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(rootMatrix.multiply(matrix))
        const group = document.createElementNS(ns, 'g')
        group.dataset.nmrSignal = signal.id
        const ring = document.createElementNS(ns, 'circle')
        ring.setAttribute('class', 'nmr-atom-hit')
        ring.setAttribute('cx', String(center.x))
        ring.setAttribute('cy', String(center.y))
        ring.setAttribute('r', '12')
        ring.setAttribute('fill', 'transparent')
        ring.setAttribute('stroke', TIER_COLORS[signal.tier])
        group.appendChild(ring)
        if (atomIndex === signal.atomIndices[0]) {
          const text = document.createElementNS(ns, 'text')
          text.setAttribute('class', 'nmr-shift-label')
          text.setAttribute('x', '0')
          text.setAttribute('y', '0')
          text.setAttribute('fill', TIER_COLORS[signal.tier])
          text.textContent = label(signal, prediction.nucleus)
          const title = document.createElementNS(ns, 'title')
          title.textContent = tooltip(signal)
          text.appendChild(title)
          group.appendChild(text)
          labels.push({ element: text, group, x: center.x, y: center.y })
        }
        atomTargets.push({ id: signal.id, x: center.x, y: center.y })
        svg.appendChild(group)
      }
    }
    svg.addEventListener('pointermove', (event) => {
      setPeakHover(false)
      const matrix = svg.getScreenCTM()
      if (!matrix) return
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
      let nearest: { id: string; distance: number } | null = null
      for (const atom of atomTargets) {
        const distance = Math.hypot(atom.x - point.x, atom.y - point.y)
        if (distance <= 12 && (!nearest || distance < nearest.distance)) nearest = { id: atom.id, distance }
      }
      // Overlapping shift labels must not steal the nearest atom's hit area.
      const group = (event.target as Element).closest<SVGGElement>('[data-nmr-signal]')
      const id = nearest?.id ?? group?.dataset.nmrSignal
      setHighlighted(id ? [id] : [])
    })
    svg.addEventListener('pointerleave', () => setHighlighted([]))
    const occupied = [...atomBoxes, ...atomTargets.map(atom => ({ x: atom.x - 14, y: atom.y - 14, width: 28, height: 28 }))]
    for (const item of labels) {
      // Reserve the rendered bold bounds so hovering cannot reintroduce collisions.
      item.element.style.fontWeight = '800'
      const box = item.element.getBBox()
      item.element.style.removeProperty('font-weight')
      const angle = Math.atan2(item.y - moleculeBox.y - moleculeBox.height / 2, item.x - moleculeBox.x - moleculeBox.width / 2)
      let placed: { x: number; y: number; width: number; height: number } | undefined
      for (let radius = 24; !placed; radius += 12) {
        for (const offset of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, Math.PI]) {
          const candidate = { x: item.x + Math.cos(angle + offset) * radius - box.width / 2, y: item.y + Math.sin(angle + offset) * radius - box.height / 2, width: box.width, height: box.height }
          if (occupied.some(other => candidate.x < other.x + other.width + 4 && candidate.x + candidate.width + 4 > other.x && candidate.y < other.y + other.height + 4 && candidate.y + candidate.height + 4 > other.y)) continue
          placed = candidate
          break
        }
      }
      occupied.push(placed)
      item.element.setAttribute('x', String(placed.x - box.x))
      item.element.setAttribute('y', String(placed.y - box.y))
      const guide = document.createElementNS(ns, 'line')
      guide.setAttribute('class', 'nmr-shift-guide')
      guide.setAttribute('x1', String(item.x))
      guide.setAttribute('y1', String(item.y))
      guide.setAttribute('x2', String(Math.max(placed.x, Math.min(item.x, placed.x + placed.width))))
      guide.setAttribute('y2', String(Math.max(placed.y, Math.min(item.y, placed.y + placed.height))))
      guide.setAttribute('stroke', item.element.getAttribute('fill')!)
      guide.setAttribute('stroke-width', '0.8')
      guide.setAttribute('opacity', '0.6')
      guide.setAttribute('pointer-events', 'none')
      item.group.insertBefore(guide, item.group.firstChild)
    }
    const left = Math.min(moleculeBox.x, ...occupied.map(box => box.x)) - 8
    const top = Math.min(moleculeBox.y, ...occupied.map(box => box.y)) - 8
    const right = Math.max(moleculeBox.x + moleculeBox.width, ...occupied.map(box => box.x + box.width)) + 8
    const bottom = Math.max(moleculeBox.y + moleculeBox.height, ...occupied.map(box => box.y + box.height)) + 8
    const fit = () => {
      const width = Math.max(right - left, host.clientWidth / 1.25)
      const height = Math.max(bottom - top, host.clientHeight / 1.25)
      svg.setAttribute('viewBox', `${(left + right - width) / 2} ${(top + bottom - height) / 2} ${width} ${height}`)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    return () => observer.disconnect()
  }, [prediction, structureRef, editorOptions])

  useEffect(() => {
    structureRef.current?.querySelectorAll<SVGGElement>('[data-nmr-signal]').forEach((group) => {
      const active = highlighted.includes(group.dataset.nmrSignal!)
      group.classList.toggle('active', active)
      group.querySelector('circle')?.setAttribute('stroke-width', active ? '2.5' : '0')
      group.querySelector('text')?.setAttribute('font-weight', active ? '800' : '600')
    })
  }, [highlighted, structureRef])

  // B7-09B：独立结果窗之间切换焦点时，浏览器不会给上一个窗口派发 pointerleave；
  // 失焦时主动清掉高亮，避免上一扇窗留下旧信号的圈线和粗体标签。
  useEffect(() => {
    const clear = () => {
      setHighlighted([])
      setPeakHover(false)
    }
    window.addEventListener('blur', clear)
    return () => window.removeEventListener('blur', clear)
  }, [])

  const hoverPeak = (event: React.PointerEvent<SVGSVGElement>) => {
    if (spectrum.x.length === 0) return
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    if (point.x < 0 || point.x > spectrumWidth || point.y < 0 || point.y > spectrumHeight) {
      setPeakHover(false)
      setHighlighted([])
      return
    }
    let nearest: { delta: number; distance: number } | null = null
    for (const signal of prediction.signals) {
      if (signal.delta === null) continue
      const distance = Math.abs(xFor(signal.delta) - point.x)
      if (distance <= 10 && (!nearest || distance < nearest.distance)) nearest = { delta: signal.delta, distance }
    }
    setPeakHover(nearest !== null)
    // Coincident shifts share a visible peak; show every contributing atom group.
    setHighlighted(nearest ? prediction.signals.filter(signal => signal.delta === nearest.delta).map(signal => signal.id) : [])
  }

  return (
    <div className="nmr-result-view">
      <div ref={structureRef} className="nmr-structure" data-highlighted-signal={highlighted.join(' ')} />
      <div className="nmr-spectrum-wrap">
        <svg ref={spectrumRef} className="nmr-spectrum" viewBox={`-40 -10 ${spectrumWidth + 65} ${spectrumHeight + 55}`} preserveAspectRatio="xMidYMid meet" onPointerMove={hoverPeak} onPointerLeave={() => { setHighlighted([]); setPeakHover(false) }} aria-label={message('nmr.spectrumAria', 'NMR 预测谱图')}>
          <path d={`M0 ${spectrumHeight}H${spectrumWidth}M0 0V${spectrumHeight}`} className="nmr-axis" />
          {spectrum.x.length > 0 && Array.from({ length: 6 }, (_, index) => {
            const ppm = spectrum.x[0] + (spectrum.x[spectrum.x.length - 1] - spectrum.x[0]) * index / 5
            const x = xFor(ppm)
            return <g key={ppm}><path d={`M${x} ${spectrumHeight}v5`} className="nmr-axis" /><text x={x} y={spectrumHeight + 18} textAnchor="middle" style={{ fontSize: axisFontSize }}>{ppm.toFixed(prediction.nucleus === '1H' ? 1 : 0)}</text></g>
          })}
          <polyline points={points} className="nmr-spectrum-line" />
          {prediction.signals.filter((signal) => signal.delta !== null).map((signal) => {
            const x = xFor(signal.delta!)
            return <path key={signal.id} data-nmr-peak={signal.id} d={`M${x} ${spectrumHeight}V${spectrumHeight - Math.max(25, signal.integral / Math.max(...prediction.signals.map((item) => item.integral)) * 150)}`} stroke={TIER_COLORS[signal.tier]} className={highlighted.includes(signal.id) ? 'nmr-peak active' : 'nmr-peak'} />
          })}
          {peakPositions.map((peak, index) => {
            const left = Math.max(0, peak.x - 10, index === 0 ? 0 : (peakPositions[index - 1].x + peak.x) / 2)
            const right = Math.min(spectrumWidth, peak.x + 10, index === peakPositions.length - 1 ? spectrumWidth : (peakPositions[index + 1].x + peak.x) / 2)
            const signal = prediction.signals.find(signal => signal.delta === peak.delta)!
            return <rect key={peak.delta} data-nmr-peak-hit={signal.id} x={left} y={0} width={right - left} height={spectrumHeight} fill="transparent" />
          })}
          <text x={spectrumWidth + 12} y={spectrumHeight + 36} style={{ fontSize: axisFontSize }}>ppm</text>
        </svg>
        {peakHover && (
          <div className="nmr-peak-tooltip" role="tooltip" data-nmr-tooltip-signals={highlighted.join(' ')}>
            {prediction.signals.filter(signal => highlighted.includes(signal.id)).map(signal => <div key={signal.id}>{tooltip(signal)}</div>)}
          </div>
        )}
      </div>
      <footer className="nmr-footer">
        <span>{message('nmr.engine', '引擎：分子谱学-核磁 (MolSpect-NMR) 本地版 {version}').replace('{version}', prediction.meta.engineVersion)}</span>
        <span className="nmr-footer-license">
          {message('nmr.data', '数据：NMRShiftDB 2026-03 · nmrshiftdb2 Database License')}
          <button
            type="button"
            className="nmr-license-help"
            aria-label={message('nmr.licenseHelp', '数据许可说明')}
            aria-expanded={licenseOpen}
            aria-controls={licenseId}
            onClick={() => setLicenseOpen(!licenseOpen)}
          >
            <span aria-hidden="true">{licenseOpen ? '▾' : '▸'}</span>
          </button>
        </span>
        {licenseOpen && (
          <div id={licenseId} className="nmr-license-popover" role="note" tabIndex={0} aria-label={message('nmr.licensePanel', '数据来源与许可全文')}>
            <strong>nmrshiftdb2 Database License</strong>
            <p>{message('nmr.licenseIntro', '数据来自 nmrshiftdb2（www.nmrshiftdb.org），本程序按该许可分发由其内容派生的 HOSE 数据。')}</p>
            <code>https://sourceforge.net/p/nmrshiftdb2/code/HEAD/tree/trunk/snapshots/nmrshiftdb2datalicense.txt</code>
            <p>{message('nmr.licenseFile', '许可全文随安装包提供：licenses/NMRShiftDB-DATA-LICENSE.txt')}</p>
            <pre>{dataLicense}</pre>
          </div>
        )}
      </footer>
    </div>
  )
}
