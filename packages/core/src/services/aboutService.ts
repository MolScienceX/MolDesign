type AboutListener = (isOpen: boolean) => void

let listener: AboutListener | null = null

export const aboutService = {
  subscribe(nextListener: AboutListener) {
    listener = nextListener
    return () => {
      if (listener === nextListener) {
        listener = null
      }
    }
  },

  open() {
    listener?.(true)
  },

  close() {
    listener?.(false)
  },
}
