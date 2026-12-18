import { useLayoutEffect, useRef, useState } from 'react'
import { ARROW_KIND_GROUPS, arrowKinds, getActiveArrowMode, type ArrowKindGroup } from '../../services/canvas/arrowKinds'
import { message } from '../../../../../shared/i18n'
import { ShellIcon } from '../shell/ShellIcon'

const arrowGroupKey: Record<string, string> = {
  '单向': 'arrowGroup.single',
  '平衡与双向': 'arrowGroup.equilibrium',
  '不平衡': 'arrowGroup.unbalanced',
  '机理与其他': 'arrowGroup.mechanism',
}

/** 箭头类型选择面板：锚定在左栏箭头按钮右侧 +6px（与模板库二级面板同一算法）。 */
export function ArrowKindPopover({ anchor, onPick, onClose }: {
  anchor: HTMLElement | null
  onPick: (mode: string) => void
  onClose: () => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const active = getActiveArrowMode()

  useLayoutEffect(() => {
    const anchorRect = anchor?.getBoundingClientRect()
    const panel = panelRef.current?.getBoundingClientRect()
    if (!anchorRect || !panel) return
    const left = anchorRect.right + 6 + panel.width <= window.innerWidth - 8
      ? anchorRect.right + 6
      : Math.max(8, anchorRect.left - panel.width - 6)
    setPosition({ left, top: Math.max(8, Math.min(anchorRect.top, window.innerHeight - panel.height - 8)) })
  }, [anchor])

  useLayoutEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as Element
      if (!target.closest('.arrow-kind-popover') && !anchor?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [anchor, onClose])

  return (
    <div
      ref={panelRef}
      className="arrow-kind-popover"
      data-testid="arrow-kind-popover"
      role="dialog"
      aria-label={message('arrowKind.title')}
      style={position}
    >
      <header><strong>{message('arrowKind.title')}</strong><button type="button" title={message('arrowKind.close')} aria-label={message('arrowKind.close')} onClick={onClose}>×</button></header>
      <div className="arrow-kind-body">
        {(ARROW_KIND_GROUPS as ArrowKindGroup[]).map((group) => (
          <section key={group}>
            <h3>{message(arrowGroupKey[group] ?? group, group)}</h3>
            <div className="arrow-kind-grid">
              {arrowKinds.filter((kind) => kind.group === group).map((kind) => (
                <button
                  key={kind.mode}
                  type="button"
                  className={active === kind.mode ? 'active' : ''}
                  data-testid={`arrow-kind-${kind.mode}`}
                  title={message(`arrowKind.${kind.mode}`, kind.label)}
                  aria-label={message(`arrowKind.${kind.mode}`, kind.label)}
                  onClick={() => onPick(kind.mode)}
                >
                  <ShellIcon name={kind.icon} />
                  <span className="sr-only">{message(`arrowKind.${kind.mode}`, kind.label)}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
