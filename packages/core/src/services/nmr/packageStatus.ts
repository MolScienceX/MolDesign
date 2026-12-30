import { useSyncExternalStore } from 'react'
import { officialPackage } from './nmrOperation'
import { packageReason, type Availability } from '../../../../../shared/packageReason'

let state: Availability = 'checking'
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let polling = false
export async function refreshPackage() {
  if (polling) return
  polling = true
  let next: Availability
  try { next = (await officialPackage({ action: 'status' })).mode }
  catch { next = 'unavailable' }
  finally { polling = false }
  if (state !== next) {
    state = next
    for (const listener of listeners) listener()
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refreshPackage()
    timer = setInterval(() => void refreshPackage(), 1500)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) clearInterval(timer)
  }
}
export const packageMode = () => state
export const usePackageMode = () => useSyncExternalStore(subscribe, packageMode)
export function unavailableReason(english: boolean) {
  const reason = packageReason(state, english)
  return reason && 'MolSpect-NMR-offline · ' + reason
}
