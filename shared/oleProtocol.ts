export const OLE_SESSION_PATTERN = /^\{[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\}$/i

export function isOleSessionId(value: unknown): value is string {
  return typeof value === 'string' && OLE_SESSION_PATTERN.test(value)
}
