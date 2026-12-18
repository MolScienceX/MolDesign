export type UnsavedChoice = 'save' | 'discard' | 'cancel'

type UnsavedRequestListener = () => void

let listener: UnsavedRequestListener | null = null
let resolver: ((choice: UnsavedChoice) => void) | null = null

export const unsavedChangesService = {
  subscribe(nextListener: UnsavedRequestListener) {
    listener = nextListener
    return () => {
      if (listener === nextListener) {
        listener = null
      }
    }
  },

  request(): Promise<UnsavedChoice> {
    if (resolver) {
      resolver('cancel')
    }

    return new Promise((resolve) => {
      resolver = resolve
      listener?.()
    })
  },

  resolve(choice: UnsavedChoice) {
    resolver?.(choice)
    resolver = null
  },
}
