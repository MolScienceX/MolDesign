/** @experimental Trial 1. One transferred port per host-created view. */
export interface ViewBinding {
  version: 1
  packageVersion: string
  task: string
  windowId: string
  grant: string
}
export type ViewOutput = 'table' | 'svg' | 'png'
export type ViewRequest = ViewBinding & { kind: ViewOutput; request: string }
export type ViewReply = ViewRequest & { content: string }
export type ViewReceipt = ViewRequest & { outcome: 'done' | 'cancelled' | 'failed' }
export type ViewLanguage = ViewBinding & { kind: 'locale'; locale: string }
export type ViewEvent = ViewBinding & { kind: 'connected' | 'ready' | 'enter' | 'focus' | 'escape' | 'failed' }
export type ViewStart<T> = ViewBinding & { kind: 'start'; locale: string; result: T }
export function sameView(binding: ViewBinding, value: unknown): value is ViewBinding {
  if (!value || typeof value !== 'object') return false
  const item = value as ViewBinding
  return item.version === 1 && item.packageVersion === binding.packageVersion && item.task === binding.task && item.windowId === binding.windowId && item.grant === binding.grant
}
export type ViewState = ViewBinding & { kind: 'clear' | 'hide' | 'show' }
