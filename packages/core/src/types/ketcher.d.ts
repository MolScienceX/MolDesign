import type { Ketcher } from '../ketcher'

declare global {
  interface Window {
    ketcher?: Ketcher
  }
}

export {}
