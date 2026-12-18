import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from 'react'
import { message } from '../../../../../shared/i18n'
import { recoveryService } from '../../services/document/crashRecovery'

export function RecoveryDialog() {
  const records = useSyncExternalStore(recoveryService.subscribe, recoveryService.getSnapshot)
  const dialog = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!records) return
    const previous = document.activeElement
    dialog.current?.querySelector('button')?.focus()
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      recoveryService.resolve({ action: 'later' })
    }
    window.addEventListener('keydown', onEscape, true)
    return () => {
      window.removeEventListener('keydown', onEscape, true)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [records])

  function keepFocus(event: KeyboardEvent<HTMLElement>): void {
    if (event.key !== 'Tab') return
    const buttons = event.currentTarget.querySelectorAll('button')
    const first = buttons[0]
    const last = buttons[buttons.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  if (!records) return null
  const title = message('recovery.title')
  const all = records.map(({ draftId }) => draftId)
  return (
    <div className="dialog-backdrop" role="presentation">
      <section ref={dialog} className="unsaved-dialog recovery-dialog" role="dialog" aria-modal="true" aria-label={title} onKeyDown={keepFocus}>
        <h2>{title}</h2>
        <ul className="recovery-list">
          {records.map(({ draftId, documentName, savedAt, source }) => (
            <li key={draftId} className="recovery-row" data-testid="recovery-draft">
              <div>
                <strong>{documentName}</strong>
                <p>{source?.localPath ?? source?.displayName ?? message('recovery.unsavedSource')}</p>
                <p>{savedAt ? new Date(savedAt).toLocaleString() : message('recovery.unknownTime')}</p>
              </div>
              <div className="dialog-actions">
                <button type="button" data-testid={`recovery-restore-${draftId}`} onClick={() => recoveryService.resolve({ action: 'restore', draftIds: [draftId] })}>
                  {message('recovery.restore')}
                </button>
                <button type="button" data-testid={`recovery-discard-${draftId}`} onClick={() => recoveryService.resolve({ action: 'discard', draftIds: [draftId] })}>
                  {message('recovery.discard')}
                </button>
              </div>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <button type="button" data-testid="recovery-restore-all" onClick={() => recoveryService.resolve({ action: 'restore', draftIds: all })}>
            {message('recovery.restoreAll')}
          </button>
          <button type="button" data-testid="recovery-discard-all" onClick={() => recoveryService.resolve({ action: 'discard', draftIds: all })}>
            {message('recovery.discardAll')}
          </button>
          <button type="button" data-testid="recovery-later" onClick={() => recoveryService.resolve({ action: 'later' })}>
            {message('recovery.later')}
          </button>
        </div>
      </section>
    </div>
  )
}
