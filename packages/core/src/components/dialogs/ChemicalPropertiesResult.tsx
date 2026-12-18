import { useId } from 'react'
import type { UiLocale } from '../../../../../shared/i18n'
import type { ChemicalPropertiesState } from '../../ketcher/chemicalPropertiesRequest'
import { chemicalPropertiesText } from './chemicalPropertiesText'
import './ChemicalPropertiesResult.css'

export interface ChemicalPropertiesResultProps {
  state: ChemicalPropertiesState | null
  locale: UiLocale
}

function massLabels(values: readonly number[]): string[] {
  const distinct = new Set(values).size
  for (let digits = 6; digits <= 15; digits += 1) {
    const labels = values.map((value) => value.toFixed(digits))
    if (new Set(labels).size === distinct) return labels
  }
  return values.map(String)
}

function percentage(value: number): string {
  return value !== 0 && Math.abs(value) < 0.000001 ? value.toExponential(6) : String(Number(value.toFixed(6)))
}

export function ChemicalPropertiesResult({ state, locale }: ChemicalPropertiesResultProps) {
  const id = useId()
  const text = chemicalPropertiesText[locale]
  let message: string | undefined
  if (state === null) message = text.blank
  else if (state.status === 'idle') message = text.idle[state.reason]
  else if (state.status === 'loading') message = text.loading
  else if (state.status === 'unavailable') {
    message = text.unavailable[state.reason]
    if (state.reason === 'composition-unavailable' && state.compositionReason) message += ` ${text.composition[state.compositionReason]}`
  }

  if (!state || state.status !== 'ready') {
    return <section className="chemical-properties-result" lang={locale} aria-label={text.title} aria-busy={state?.status === 'loading'}>
      <p className="chemical-properties-result__status" role="status">{message}</p>
    </section>
  }

  const { properties, distribution } = state
  const rows = [
    [text.formula, properties.gross],
    [text.exactMass, `${properties['monoisotopic-mass']} g/mol`],
    [text.molecularWeight, `${properties['molecular-weight']} g/mol`],
    [text.massComposition, properties['mass-composition'].replace(/([A-Z][a-z]?\s+)(\d+(?:\.\d+)?)(?:\s*%)?/g, '$1$2%')],
  ]
  const peaks = distribution.status === 'ok' ? distribution.peaks : []
  const labels = massLabels(peaks.map((peak) => peak.mass))
  const min = peaks.reduce((value, peak) => Math.min(value, peak.mass), Infinity)
  const max = peaks.reduce((value, peak) => Math.max(value, peak.mass), -Infinity)
  const padding = min === max ? 0.5 : (max - min) * 0.04
  const leftMass = min - padding
  const rightMass = max + padding
  const x = (mass: number) => 76 + (mass - leftMass) / (rightMass - leftMass) * 544
  const y = (intensity: number) => 204 - intensity * 1.64
  const ticks = peaks.length ? Array.from({ length: 3 }, (_, index) => leftMass + (rightMass - leftMass) * index / 2) : []
  const tickLabels = massLabels(ticks)

  return (
    <section className="chemical-properties-result" lang={locale} aria-label={text.title}>
      <table className="chemical-properties-result__basic">
        <caption>{text.basic}</caption>
        <tbody>{rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}</tbody>
      </table>
      <section aria-labelledby={`${id}-distribution`}>
        <h3 id={`${id}-distribution`}>{text.distribution}</h3>
        <p className="chemical-properties-result__note">{text.neutral}</p>
        {distribution.status === 'unavailable' ? (
          <p className="chemical-properties-result__status" role="status"><strong>{text.distributionUnavailable}</strong><br />{text.distributionReasons[distribution.reason]}</p>
        ) : (
          <>
            <div className="chemical-properties-result__chart-scroll" role="region" aria-label={text.scrollChart} tabIndex={0}>
              <svg className="chemical-properties-result__chart" viewBox="0 0 680 272" role="img" aria-labelledby={`${id}-chart-title`} aria-describedby={`${id}-chart-description`}>
                <title id={`${id}-chart-title`}>{text.chart}</title>
                <desc id={`${id}-chart-description`}>{text.chartDescription}</desc>
                {[0, 50, 100].map((value) => <g key={value} className="chemical-properties-result__grid" aria-hidden="true">
                  <line x1={76} x2={620} y1={y(value)} y2={y(value)} />
                  <text x={66} y={y(value) + 4} textAnchor="end">{value}</text>
                </g>)}
                <line className="chemical-properties-result__axis" x1={76} x2={76} y1={40} y2={204} />
                {ticks.map((value, index) => <g key={index} className="chemical-properties-result__tick" aria-hidden="true">
                  <line x1={x(value)} x2={x(value)} y1={204} y2={210} />
                  <text x={x(value)} y={228} textAnchor="middle">{tickLabels[index]}</text>
                </g>)}
                <text className="chemical-properties-result__axis-label" x={348} y={258} textAnchor="middle">{text.mass}</text>
                <text className="chemical-properties-result__axis-label" transform="translate(18 122) rotate(-90)" textAnchor="middle">{text.intensity}</text>
                {peaks.map((peak, index) => <line key={index} className="chemical-properties-result__stick" data-peak-index={index}
                  x1={x(peak.mass)} x2={x(peak.mass)} y1={204} y2={y(peak.relativeIntensity)}>
                  <title>{`${text.peak} ${index + 1}: ${String(peak.mass)} g/mol; ${String(peak.relativeIntensity)}%`}</title>
                </line>)}
              </svg>
            </div>
            <div className="chemical-properties-result__table-scroll" role="region" aria-label={text.scrollTable} tabIndex={0}>
              <table className="chemical-properties-result__peaks">
                <caption>{text.peaks} ({peaks.length})</caption>
                <thead><tr><th scope="col">{text.peak}</th><th scope="col">{text.mass}</th><th scope="col">{text.intensity}</th></tr></thead>
                <tbody>{peaks.map((peak, index) => <tr key={index} data-peak-index={index}>
                  <th scope="row">{index + 1}</th>
                  <td title={`${String(peak.mass)} g/mol`}>{labels[index]}</td>
                  <td title={`${String(peak.relativeIntensity)}%`}>{percentage(peak.relativeIntensity)}%</td>
                </tr>)}</tbody>
              </table>
            </div>
            <p className="chemical-properties-result__note">{text.rounding}</p>
            <p className="chemical-properties-result__note">{text.tolerance}: {distribution.mergeToleranceDa} g/mol · {text.threshold}: {percentage(distribution.minRelativeIntensity)}% · {text.omitted}: {percentage(distribution.omittedProbability * 100)}%</p>
          </>
        )}
      </section>
    </section>
  )
}
