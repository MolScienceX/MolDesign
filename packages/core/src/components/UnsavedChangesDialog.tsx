import { useEffect, useRef, useState } from 'react'
import { message } from '../../../../shared/i18n'
import {
  unsavedChangesService,
  type UnsavedChoice,
  type UnsavedCloseMode,
} from '../services/document/unsavedChangesService'

export function UnsavedChangesDialog() {
  const [mode, setMode] = useState<UnsavedCloseMode | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)

  useEffect(() => unsavedChangesService.subscribe(setMode), [])

  useEffect(() => {
    if (mode === null) return
    const previous = document.activeElement
    cancelButton.current?.focus()
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      unsavedChangesService.resolve('cancel')
      setMode(null)
    }
    window.addEventListener('keydown', onEscape, true)
    return () => {
      window.removeEventListener('keydown', onEscape, true)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [mode])

  function choose(choice: UnsavedChoice) {
    unsavedChangesService.resolve(choice)
    setMode(null)
  }

  if (mode === null) return null
  const download = mode === 'download'

  return (
    <div className="dialog-backdrop" role="presentation">
      <section
        className="unsaved-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-dialog-title"
      >
        <h2 id="unsaved-dialog-title">{message('window.closePromptTitle')}</h2>
        <p>{message(download ? 'retained.closePrompt' : 'document.closePrompt')}</p>
        <div className="dialog-actions">
          <button
            type="button"
            data-testid="unsaved-save"
            onClick={() => choose('save')}
          >
            {message(download ? 'retained.downloadCopy' : 'file.save')}
          </button>
          {download && (
            <button type="button" data-testid="unsaved-retain" onClick={() => choose('retain')}>
              {message('retained.closeAndKeep')}
            </button>
          )}
          <button
            type="button"
            data-testid="unsaved-discard"
            onClick={() => choose('discard')}
          >
            {message(download ? 'retained.discardChanges' : 'window.closePromptDiscard')}
          </button>
          <button
            type="button"
            data-testid="unsaved-cancel"
            ref={cancelButton}
            onClick={() => choose('cancel')}
          >
            {message('format.cancel')}
          </button>
        </div>
      </section>
    </div>
  )
}
