import { useEffect, useState } from 'react'
import { getPlatform } from '../../platform'
import { officialPackage } from '../../services/nmr/nmrOperation'

// Desktop keeps the window on its admitted release through conversion,
// failed attempts, drawing and retries. Web has no independent switch.
export function useWindowReservation(id: string | undefined, native = false) {
  const desktop = native || !!getPlatform().nmrResults
  const [value, setValue] = useState<{ id: string; ok: boolean }>()
  useEffect(() => {
    if (!desktop || !id) return
    let disposed = false
    const release = () => void officialPackage({ action: 'release', id }).catch(() => {})
    let held = false
    void officialPackage({ action: 'reserve', id }).then(() => {
      held = true
      if (disposed) release()
      else setValue({ id, ok: true })
    }, () => { if (!disposed) setValue({ id, ok: false }) })
    return () => {
      disposed = true
      if (held) release()
    }
  }, [desktop, id])
  if (!desktop) return 'ready'
  return !value || value.id !== id ? 'pending' : value.ok ? 'ready' : 'failed'
}
