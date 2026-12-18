import { useEffect, useState } from 'react'
import {
  unsavedChangesService,
  type UnsavedChoice,
} from '../services/document/unsavedChangesService'

export function UnsavedChangesDialog() {
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    return unsavedChangesService.subscribe(() => setIsOpen(true))
  }, [])

  function choose(choice: UnsavedChoice) {
    unsavedChangesService.resolve(choice)
    setIsOpen(false)
  }

  if (!isOpen) return null

  return (
    <div className="dialog-backdrop" role="presentation">
      <section
        className="unsaved-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-dialog-title"
      >
        <h2 id="unsaved-dialog-title">保存更改</h2>
        <p>当前文档有未保存的更改。是否保存后再继续？</p>
        <div className="dialog-actions">
          <button
            type="button"
            data-testid="unsaved-save"
            onClick={() => choose('save')}
          >
            保存
          </button>
          <button
            type="button"
            data-testid="unsaved-discard"
            onClick={() => choose('discard')}
          >
            不保存
          </button>
          <button
            type="button"
            data-testid="unsaved-cancel"
            onClick={() => choose('cancel')}
          >
            取消
          </button>
        </div>
      </section>
    </div>
  )
}
