import { message } from '../../../../../shared/i18n'

export type ToastLevel = 'info' | 'warning' | 'error'

export interface ToastAction {
  label: string
  onActivate: () => void
}

export interface ToastMessage {
  id: number
  level: ToastLevel
  text: string
  action?: ToastAction
}

const ICONS: Record<ToastLevel, string> = {
  info: 'i',
  warning: '!',
  error: '×',
}

function levelLabel(level: ToastLevel): string {
  if (level === 'info') return message('toast.info', '提示')
  if (level === 'warning') return message('toast.warning', '注意')
  return message('toast.error', '错误')
}

/**
 * 提示条：同一时刻只显示最新一条，避免旧提示堆叠遮挡画布；
 * 但按级别区分颜色、图标与自动消失策略（错误/警告常驻，普通提示自动消失）。
 *
 * 只显示一条是有意为之：错误必须能被下一条明确替换，且 aria 只有一个 live region，
 * 屏幕阅读器不会重复播报历史消息。
 */
export function ToastStack({ messages, onDismiss }: {
  messages: ToastMessage[]
  onDismiss: (id: number) => void
}) {
  const current = messages[messages.length - 1]
  if (!current) return null
  return (
    <div className={`error-toast toast-${current.level}`} role="alert" data-testid="toast">
      <span className="toast-icon" aria-hidden="true">{ICONS[current.level]}</span>
      <span className="toast-text">
        <span className="toast-label">{levelLabel(current.level)}</span>
        {current.text}
      </span>
      {current.action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            const action = current.action
            onDismiss(current.id)
            action?.onActivate()
          }}
        >
          {current.action.label}
        </button>
      )}
      <button type="button" className="toast-dismiss" aria-label={message('toast.dismiss', '关闭提示')} onClick={() => onDismiss(current.id)}>×</button>
    </div>
  )
}
