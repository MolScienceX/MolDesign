import { useEffect, useState } from 'react'
import { confirmService } from '../../services/confirmService'
import { isComposingKeyboardEvent } from '../../services/input/keyboardFocus'
import { message } from '../../../../../shared/i18n'

/**
 * 通用确认框（目前用于"保存为有损格式"）。与 UnsavedChangesDialog 同一套样式与交互约定：
 * Esc 取消、Enter 确认、按钮带 data-testid 方便 E2E 精确定位。
 */
export function ConfirmDialog() {
  const [pending, setPending] = useState(() => confirmService.pending)

  useEffect(() => confirmService.subscribe(() => setPending(confirmService.pending)), [])

  useEffect(() => {
    if (!pending) return
    const keydown = (event: KeyboardEvent) => {
      if (isComposingKeyboardEvent(event)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (pending.kind === 'choice') confirmService.resolveChoice(null)
        else confirmService.resolve(false)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        if (pending.kind === 'choice') {
          const primary = pending.request.options.find((option) => option.primary)
          if (primary) confirmService.resolveChoice(primary.id)
        } else confirmService.resolve(true)
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [pending])

  if (!pending) return null
  const { title, message: body } = pending.request
  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="unsaved-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" data-testid="confirm-dialog">
        <h2 id="confirm-dialog-title">{title}</h2>
        <p>{body}</p>
        <div className="dialog-actions">
          {pending.kind === 'choice'
            ? pending.request.options.map(({ id, label }) => (
              <button key={id} type="button" data-testid={`confirm-choice-${id}`} onClick={() => confirmService.resolveChoice(id)}>
                {label}
              </button>
            ))
            : <>
              <button type="button" data-testid="confirm-accept" onClick={() => confirmService.resolve(true)}>
                {pending.request.confirmLabel ?? message('confirm.continue')}
              </button>
              <button type="button" data-testid="confirm-cancel" onClick={() => confirmService.resolve(false)}>
                {pending.request.cancelLabel ?? message('confirm.cancel')}
              </button>
            </>}
        </div>
      </section>
    </div>
  )
}
