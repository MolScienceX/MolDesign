export type UnsavedChoice = 'save' | 'retain' | 'discard' | 'cancel'

export type UnsavedCloseMode = 'save' | 'download'

type UnsavedRequestListener = (mode: UnsavedCloseMode) => void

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

  request(mode: UnsavedCloseMode = 'save'): Promise<UnsavedChoice> {
    if (resolver) {
      resolver('cancel')
    }

    return new Promise((resolve) => {
      resolver = resolve
      listener?.(mode)
    })
  },

  resolve(choice: UnsavedChoice) {
    resolver?.(choice)
    resolver = null
  },
}
