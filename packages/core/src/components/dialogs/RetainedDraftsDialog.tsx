import { useEffect, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import { subscribeShellEvent } from '../../services/commands/shellEvents'
import { openRetainedDraft } from '../../services/document/crashRecovery'
import { listRetainedDrafts, removeRetainedDraft, type RetainedDraft } from '../../services/document/retainedDrafts'

export function RetainedDraftsDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [shown, setShown] = useState(false)
  const [working, setWorking] = useState(false)
  const [drafts, setDrafts] = useState<RetainedDraft[]>([])
  const [pendingRemoval, setPendingRemoval] = useState<RetainedDraft | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function refresh(): Promise<void> {
    try {
      setDrafts(await listRetainedDrafts())
    } catch {
      setError('retained.listFailed')
    }
  }

  useEffect(() => subscribeShellEvent('retained:open', () => setShown(true)), [])

  useEffect(() => {
    if (!shown) return
    const current = dialog.current
    current?.showModal()
    return () => current?.close()
  }, [shown])

  useEffect(() => {
    if (!shown) return
    let active = true
    setWorking(true)
    void listRetainedDrafts().then(
      (records) => { if (active) setDrafts(records) },
      () => { if (active) setError('retained.listFailed') },
    ).finally(() => { if (active) setWorking(false) })
    return () => { active = false }
  }, [shown])

  function close(): void {
    setShown(false)
    setError(null)
    setPendingRemoval(null)
    setDrafts([])
  }

  async function open(draft: RetainedDraft): Promise<void> {
    setWorking(true)
    setError(null)
    try {
      if (await openRetainedDraft(draft)) close()
      else {
        setError('retained.openFailed')
        await refresh()
      }
    } finally {
      setWorking(false)
    }
  }

  async function remove(draft: RetainedDraft): Promise<void> {
    setWorking(true)
    setPendingRemoval(null)
    setError(null)
    try {
      if (!await removeRetainedDraft(draft)) setError('retained.listChanged')
      await refresh()
    } catch {
      setError('retained.removeFailed')
    } finally {
      setWorking(false)
    }
  }

  if (!shown) return null
  return (
    <dialog
      ref={dialog}
      className="unsaved-dialog recovery-dialog"
      aria-labelledby="retained-drafts-title"
      data-testid="retained-drafts"
      onCancel={(event) => {
        event.preventDefault()
        if (!working) {
          if (pendingRemoval) setPendingRemoval(null)
          else close()
        }
      }}
    >
      <h2 id="retained-drafts-title">{message('file.openDrafts')}</h2>
      <p>{message('retained.storageHint')}</p>
      {error && <p role="alert">{message(error)}</p>}
      {working && <p role="status">{message('retained.working')}</p>}
      {!working && !error && drafts.length === 0 && <p>{message('retained.empty')}</p>}
      <ul className="recovery-list">
        {drafts.map((record) => (
          <li key={record.id} className="recovery-row" data-testid="retained-draft">
            <div>
              <strong>{record.draft.documentName}</strong>
              <p>{new Date(record.draft.savedAt).toLocaleString()}</p>
            </div>
            <div className="dialog-actions">
              <button type="button" disabled={working || pendingRemoval !== null} onClick={() => void open(record)} data-testid="retained-open">
                {message('file.open')}
              </button>
              <button type="button" disabled={working || pendingRemoval !== null} onClick={() => setPendingRemoval(record)} data-testid="retained-remove">
                {message('retained.remove')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {pendingRemoval && (
        <div>
          <p>{message('retained.confirmRemove').replace('{name}', () => pendingRemoval.draft.documentName)}</p>
          <div className="dialog-actions">
            <button type="button" onClick={() => void remove(pendingRemoval)} data-testid="retained-confirm-remove">{message('retained.remove')}</button>
            <button type="button" onClick={() => setPendingRemoval(null)}>{message('format.cancel')}</button>
          </div>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={working} onClick={close} data-testid="retained-close">{message('format.cancel')}</button>
      </div>
    </dialog>
  )
}
