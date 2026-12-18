const OLE_MOLD_CONTAINER_PREFIX = 'moldesign-mold-base64/1\n'
const OLE_MOLD_CONTAINER_PREFIX_CRLF = 'moldesign-mold-base64/1\r\n'

export function encodeOleContainer(base64: string): string {
  return `${OLE_MOLD_CONTAINER_PREFIX}${base64}`
}

export function decodeOleContainer(content: string): string | null {
  if (content.startsWith(OLE_MOLD_CONTAINER_PREFIX_CRLF)) {
    return content.slice(OLE_MOLD_CONTAINER_PREFIX_CRLF.length)
  }
  return content.startsWith(OLE_MOLD_CONTAINER_PREFIX)
    ? content.slice(OLE_MOLD_CONTAINER_PREFIX.length)
    : null
}
