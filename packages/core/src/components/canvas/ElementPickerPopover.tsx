import { useLayoutEffect, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import { ElementColor, Elements, Generics, type GenericsType } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { elementTitle, genericLabel } from '../../services/genericsZh'

export type ElementPickerKind = 'period' | 'extended'

function elementColumn(period: number, group: number, number: number): number {
  if (period === 1) return number === 1 ? 1 : 18
  if (period === 2 || period === 3) return group <= 2 ? group : group + 10
  if (period === 4) return number - 18
  if (period === 5) return number - 36
  if (period === 6) {
    if (number === 55) return 1
    if (number === 56) return 2
    if (number === 57) return 3
    if (number >= 72) return number - 68
  }
  if (period === 7) {
    if (number === 87) return 1
    if (number === 88) return 2
    if (number === 89) return 3
    if (number >= 104) return number - 100
  }
  return group
}

function PeriodTable({ onSelect }: { onSelect: (label: string) => void }) {
  const elements = Elements.getAll()
  const main = elements.filter((element) => !((element.number >= 58 && element.number <= 71) || (element.number >= 90 && element.number <= 103)))
  const lanthanides = elements.filter((element) => element.number >= 58 && element.number <= 71)
  const actinides = elements.filter((element) => element.number >= 90 && element.number <= 103)
  const renderButton = (element: (typeof elements)[number], column?: number) => (
    <button
      type="button"
      key={element.number}
      title={elementTitle(element)}
      data-testid={`period-element-${element.label}`}
      style={{ color: ElementColor[element.label] ?? 'var(--color-text)', ...(column ? { gridColumn: column, gridRow: element.period } : {}) }}
      onClick={() => onSelect(element.label)}
    >
      <span>{element.label}</span><small>{element.number}</small>
    </button>
  )
  return (
    <div className="period-picker-content">
      <div className="period-grid">{main.map((element) => renderButton(element, elementColumn(element.period, element.group, element.number)))}</div>
      <div className="f-block-grid">{lanthanides.map((element) => renderButton(element))}</div>
      <div className="f-block-grid">{actinides.map((element) => renderButton(element))}</div>
    </div>
  )
}

function GenericGroups({ groups, onSelect }: { groups: GenericsType; onSelect: (label: string) => void }) {
  return (
    <>
      {Object.entries(groups).map(([id, group]) => (
        <details key={id} open={id === 'atoms-gen' || id === 'group-gen'}>
          <summary>{genericLabel(group.title)}</summary>
          {group.itemSets.map((set, index) => (
            <div className="generic-item-set" key={`${id}-${index}`}>
              {set.displayName && <span>{genericLabel(set.displayName)}</span>}
              <div>{set.items.map((item) => (
                <button type="button" key={item.label} title={genericLabel(item.description ?? item.label)} data-testid={`generic-${item.label}`} onClick={() => onSelect(item.label)}>{item.label}</button>
              ))}</div>
            </div>
          ))}
          {group.subGroups && <GenericGroups groups={group.subGroups} onSelect={onSelect} />}
        </details>
      ))}
    </>
  )
}

export function ElementPickerPopover({ kind, anchor, onClose, onChange }: { kind: ElementPickerKind; anchor: HTMLElement; onClose: () => void; onChange: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel) return
    const anchorRect = anchor.getBoundingClientRect()
    const rect = panel.getBoundingClientRect()
    setPosition({
      left: Math.max(8, anchorRect.left - rect.width - 6),
      top: Math.max(8, Math.min(anchorRect.top, window.innerHeight - rect.height - 8)),
    })
  }, [anchor, kind])
  const select = (label: string) => {
    editorService.selectTool('atom', { label }, `atom.${label}`)
    onChange()
    onClose()
  }
  return (
    <div ref={ref} className="element-picker-popover" data-testid={`${kind}-picker`} role="dialog" aria-label={kind === 'period' ? message('tools.periodic') : message('tools.extendedPeriodic')} style={position}>
      {kind === 'period' ? <PeriodTable onSelect={select} /> : <GenericGroups groups={Generics} onSelect={select} />}
    </div>
  )
}
