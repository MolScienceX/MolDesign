import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { message } from '../../../../shared/i18n'
import type { UpdateServices, UpdateStatus } from '../../../../shared/softwareUpdates'

export function SoftwareUpdateNotice({ updates, readyTarget, onProblem }: {
  updates: UpdateServices
  readyTarget: HTMLElement | null
  onProblem(text: string): void
}) {
  const latest = useRef<UpdateStatus | undefined>(undefined)
  const revision = useRef(0)
  const mounted = useRef(false)
  const pending = useRef(false)
  const [status, setStatus] = useState<UpdateStatus>()
  const [busy, setBusy] = useState(false)

  const receive = useCallback((status: UpdateStatus) => {
    latest.current = status
    revision.current += 1
    setStatus(status)
  }, [])

  useEffect(() => {
    mounted.current = true
    const before = revision.current
    const unsubscribe = updates.subscribe(receive)
    void updates.getStatus().then((status) => {
      if (mounted.current && revision.current === before) receive(status)
    }).catch(() => undefined)
    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [receive, updates])

  const run = async (action: () => Promise<UpdateStatus>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    const before = revision.current
    try {
      const result = await action()
      if (!mounted.current) return
      if (revision.current === before) receive(result)
      if (result.phase !== 'error' && result.reason && result.reason !== 'cancelled' && result.reason !== 'save-cancelled') {
        onProblem(message('update.reason.' + result.reason))
      }
    } catch {
      if (mounted.current) onProblem(message('update.reason.internal'))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const install = (version: string) => {
    if (latest.current?.phase !== 'ready' || latest.current.version !== version) return
    void run(() => updates.install(version))
  }

  const retry = () => {
    const failed = latest.current
    if (failed?.phase !== 'error') return

    void run(async () => {
      if (failed.failure !== 'check') return updates.download()
      const checked = await updates.check()
      return checked.phase === 'available' ? updates.download() : checked
    })
  }

  if (status?.phase === 'error') {
    return (
      <div className="software-update-failure" data-testid="software-update-failure">
        <span role="status">{message('update.reason.' + (status.reason ?? 'internal'))}</span>
        <button type="button" disabled={busy} onMouseDown={(event) => event.preventDefault()} onClick={retry}>
          {message('update.retry')}
        </button>
      </div>
    )
  }

  if (status?.phase !== 'ready' || !status.version || !readyTarget) return null
  const version = status.version
  return createPortal(
    <div className="software-update-row" data-testid="software-update-row">
      <button
        type="button"
        className="software-update-button"
        data-testid="software-update"
        title={message('update.buttonHint')}
        disabled={busy}
        onClick={() => install(version)}
      >
        {message('update.button')}
      </button>
    </div>,
    readyTarget,
  )
}
