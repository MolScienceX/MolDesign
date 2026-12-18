import { APP_ORIGIN } from '../../../shared/branding'

export function isTrustedRendererUrl(
  senderUrl: string,
  developmentUrl = process.env.ELECTRON_RENDERER_URL,
): boolean {
  try {
    const sender = new URL(senderUrl)
    if (`${sender.protocol}//${sender.host}` === APP_ORIGIN) {
      return true
    }
    return developmentUrl !== undefined && sender.origin === new URL(developmentUrl).origin
  } catch {
    return false
  }
}
