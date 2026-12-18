export interface ConfirmRequest {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
}

export interface ChoiceRequest {
  title: string
  message: string
  options: Array<{ id: string; label: string; primary?: boolean }>
}

type PendingRequest =
  | { kind: 'confirm'; request: ConfirmRequest; resolve: (confirmed: boolean) => void }
  | { kind: 'choice'; request: ChoiceRequest; resolve: (choice: string | null) => void }

type Listener = () => void

let listener: Listener | null = null
let pending: PendingRequest | null = null

function replacePending(next: PendingRequest | null) {
  const previous = pending
  pending = next
  if (previous?.kind === 'confirm') previous.resolve(false)
  if (previous?.kind === 'choice') previous.resolve(null)
}

/**
 * 应用内确认框：替代 window.confirm，避免阻塞渲染线程、原生弹窗样式与应用壳不一致、
 * 以及 E2E 只能靠 page 'dialog' 事件处理。
 */
export const confirmService = {
  subscribe(next: Listener) {
    listener = next
    return () => {
      if (listener === next) listener = null
    }
  },

  request(request: ConfirmRequest): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      replacePending({ kind: 'confirm', request, resolve })
      listener?.()
    })
  },

  choose(request: ChoiceRequest): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      replacePending({ kind: 'choice', request, resolve })
      listener?.()
    })
  },

  resolve(confirmed: boolean) {
    if (pending?.kind !== 'confirm') return
    const { resolve } = pending
    pending = null
    resolve(confirmed)
    listener?.()
  },

  resolveChoice(choice: string | null) {
    if (pending?.kind !== 'choice') return
    const { resolve } = pending
    pending = null
    resolve(choice)
    listener?.()
  },

  get pending() {
    return pending
  },
}

/** 仅测试用：清空未决状态，避免跨用例泄漏。 */
export function resetConfirmService(): void {
  replacePending(null)
}
