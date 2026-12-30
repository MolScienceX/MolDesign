import { useSyncExternalStore } from 'react'
import { message, normalizeLocale, sessionLocale } from '../../../../../shared/i18n'

// Observe only the active language. Changing a next-launch preference must not
// invalidate a calculation or silently rebind an open result to another task.
export function resultLocale() {
  return normalizeLocale(document.documentElement.lang || sessionLocale())
}

export function resultMessage(key: string, fallback: string) {
  return message(key, fallback, resultLocale())
}

function subscribe(listener: () => void) {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  return () => observer.disconnect()
}

export function useResultLocale() {
  return useSyncExternalStore(subscribe, resultLocale)
}
