import { isOleSessionId } from '../../../../shared/oleProtocol'

const prefix = '--ole-session='

export function extractOleSessionArg(argv: readonly string[]): string | null {
  for (const argument of argv) {
    if (argument.startsWith(prefix)) {
      const sessionId = argument.slice(prefix.length)
      return isOleSessionId(sessionId) ? sessionId : null
    }
  }
  return null
}
