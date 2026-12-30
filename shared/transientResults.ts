const MiB = 1024 * 1024
const bytes = (value: string) => new TextEncoder().encode(value).byteLength

// A failed view must relinquish its React state too. Store only serialized data,
// with no retained editor, window, promise or document references.
export function createResultShelf<T = unknown>() {
  const entries = new Map<string, { data: string; expires: number; remove(): void }>()
  let used = 0
  function keep(id: string, value: T, signal: AbortSignal, until = Date.now() + 600000) {
    entries.get(id)?.remove()
    const data = JSON.stringify(value)
    const size = bytes(data)
    if (until <= Date.now() || signal.aborted || size > 32 * MiB) return false
    while (entries.size >= 3 || used + size > 32 * MiB) entries.values().next().value?.remove()
    const remove = () => {
      if (!entries.delete(id)) return
      used -= size
      signal.removeEventListener('abort', remove)
      clearTimeout(timer)
    }
    const timer = setTimeout(remove, Math.min(600000, until - Date.now()))
    entries.set(id, { data, expires: Math.min(until, Date.now() + 600000), remove })
    used += size
    signal.addEventListener('abort', remove, { once: true })
    return true
  }
  function take(id: string): T | undefined {
    const entry = entries.get(id)
    entry?.remove()
    if (entry && Date.now() < entry.expires) return JSON.parse(entry.data) as T
  }
  return { keep, take }
}
