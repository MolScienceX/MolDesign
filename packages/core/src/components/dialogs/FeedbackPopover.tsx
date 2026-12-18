import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react'
import { message } from '../../../../../shared/i18n'
import { FEEDBACK_FORM_URL } from '../../../../../shared/feedback'
import { getPlatform } from '../../platform'
import feedbackQr from '../../assets/feedback-qr.png?inline'

export function FeedbackPopover({ onClose }: { onClose: (restoreFocus?: boolean) => void }) {
  const panelRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    const pointerDown = (event: PointerEvent) => {
      const target = event.target as Element
      if (!panelRef.current?.contains(target) && !target.closest('[data-toolbar-trigger="help.feedback"]')) onClose(false)
    }
    document.addEventListener('keydown', keyDown, true)
    document.addEventListener('pointerdown', pointerDown, true)
    return () => {
      document.removeEventListener('keydown', keyDown, true)
      document.removeEventListener('pointerdown', pointerDown, true)
    }
  }, [onClose])

  const openForm = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    // 桌面壳交给系统默认浏览器；任何壳都不把应用页面导航到外部网站。
    event.preventDefault()
    const openExternal = getPlatform().window.openExternal
    if (openExternal) {
      void openExternal(FEEDBACK_FORM_URL)
      return
    }
    window.open(FEEDBACK_FORM_URL, '_blank', 'noopener,noreferrer')
  }

  return (
    <section ref={panelRef} className="feedback-popover" role="dialog" aria-modal="false" aria-label={message('feedback.title')} data-testid="feedback-popover">
      <header>
        <strong>{message('feedback.scan')}</strong>
        <button ref={closeRef} type="button" aria-label={message('shell.close')} onClick={() => onClose()}>×</button>
      </header>
      <img src={feedbackQr} width="220" height="220" alt={message('feedback.alt')} data-testid="feedback-qr" />
      <p className="feedback-link-row" data-testid="feedback-link-row">{message('feedback.linkHint')}<a
          href={FEEDBACK_FORM_URL}
          target="_blank"
          rel="noreferrer"
          aria-label={message('feedback.linkLabel')}
          data-testid="feedback-link"
          onClick={openForm}
        >{message('feedback.linkText')}</a></p>
    </section>
  )
}
