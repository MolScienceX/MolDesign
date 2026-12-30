import type { Nucleus } from '../nmr/nmrOperation'

/**
 * 应用外壳事件表：每个事件名对应唯一载荷类型。
 * 订阅方按事件名拿到精确类型，不再在 App.tsx 里写 `payload as {...}` 断言。
 */
export interface ShellEventPayloads {
  'settings:open': { page?: 'style' | 'general' | 'presets' } | undefined
  'import:open': undefined
  'retained:open': undefined
  'color:open': undefined
  'shortcuts:open': undefined
  'check:open': Record<string, string>
  'properties:open': undefined
  'grid:toggle': undefined
  'document:changed': { message?: string }
  'document:notice': { message: string }
  'history:status': { message?: string }
  'text:style': { property: 'font-family' | 'font-size'; value: string }
  'text:format:open': undefined
  'symbols:toggle': undefined
  'perspective:open': undefined
  'search:open': undefined
  'feedback:open': undefined
  'templates:open': undefined
  'experimental-templates:open': undefined
  'templates:save': undefined
  'official-nmr:open': undefined
  'template-plugins:open': undefined
  'nmr:open': { nucleus: Nucleus }
  'bracket:rotate': { id: string }
  'nmr:open-structure': { nucleus: Nucleus; structure: string }
  /** Office 复制结果唯一收口：所有复制入口共享同一提示，不重复、不漏报。 */
  'office:copy-result': { result: 'ole' | 'static' | 'internal' | 'smiles' }
}

export type ShellEventName = keyof ShellEventPayloads

type Listener<E extends ShellEventName> = (payload: ShellEventPayloads[E]) => void
type AnyListener = (payload: never) => void

const listeners = new Map<ShellEventName, Set<AnyListener>>()

export function subscribeShellEvent<E extends ShellEventName>(event: E, listener: Listener<E>): () => void {
  const group = listeners.get(event) ?? new Set<AnyListener>()
  group.add(listener as AnyListener)
  listeners.set(event, group)
  return () => group.delete(listener as AnyListener)
}

export function emitShellEvent<E extends ShellEventName>(
  event: E,
  ...args: undefined extends ShellEventPayloads[E]
    ? [] | [ShellEventPayloads[E]]
    : [ShellEventPayloads[E]]
): void {
  const payload = args[0] as ShellEventPayloads[E]
  listeners.get(event)?.forEach((listener) => (listener as Listener<E>)(payload))
}
