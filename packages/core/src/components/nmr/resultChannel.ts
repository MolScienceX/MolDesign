import { sameView, type ViewBinding, type ViewOutput, type ViewReply, type ViewRequest } from '../../../../plugin-sdk/src'

const MiB = 1024 * 1024
const bytes = (value: string) => new TextEncoder().encode(value).byteLength

export function openResultChannel(task: string, windowId: string, packageVersion: string, send: (packet: ViewRequest) => void) {
  const binding: ViewBinding = Object.freeze({ version: 1, packageVersion, task, windowId, grant: crypto.randomUUID() })
  let closed = false
  let pending: { packet: ViewRequest; deadline: number; finish(value?: string): void } | undefined
  function request(kind: ViewOutput) {
    return new Promise<string>((resolve, reject) => {
      if (closed || pending) return reject(new Error('Result unavailable'))
      const packet = { ...binding, request: crypto.randomUUID(), kind }
      const timer = setTimeout(() => pending?.finish(), 15000)
      pending = { packet, deadline: performance.now() + 15000, finish(content) {
        clearTimeout(timer)
        pending = undefined
        if (content) resolve(content)
        else reject(new Error('Result unavailable'))
      } }
      try { send(packet) } catch { pending?.finish() }
    })
  }
  function receive(value: unknown) {
    if (closed || !pending || performance.now() >= pending.deadline || !sameView(binding, value)) return false
    const reply = value as ViewReply
    if (Object.keys(reply).length !== Object.keys(binding).length + 3 || reply.request !== pending.packet.request || reply.kind !== pending.packet.kind) return false
    const limit = reply.kind === 'table' ? MiB : 16 * MiB
    if (!reply.content || typeof reply.content !== 'string' || reply.content.length > limit || bytes(reply.content) > limit) return false
    if (reply.kind === 'svg' && !staticGraphic(reply.content)) return false
    if (reply.kind === 'png' && !/^iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(reply.content)) return false
    pending.finish(reply.content)
    return true
  }
  return { binding, request, receive, close() { closed = true; pending?.finish() } }
}

// Accept only static SVG produced by the result view. Parse as XML so a
// namespace alias, character reference or malformed document cannot change
// what a later reader sees. Never insert the parsed nodes into the host.
const staticShapes = new Set(['svg', 'g', 'path', 'rect', 'line', 'circle', 'ellipse', 'polyline', 'polygon',
  'text', 'tspan', 'title', 'desc', 'metadata', 'style', 'defs'])
const external = /[\\@]|\/\*|url\s*\(/i

function staticGraphic(content: string) {
  if (!content.startsWith('<svg') || /<\?|<!|<\s*[\w.-]+:/.test(content) || typeof DOMParser === 'undefined') return false
  const doc = new DOMParser().parseFromString(content, 'image/svg+xml')
  if (doc.documentElement.tagName !== 'svg') return false
  for (const node of doc.getElementsByTagName('*')) {
    if (node.namespaceURI !== 'http://www.w3.org/2000/svg' || !staticShapes.has(node.tagName)) return false
    if (node.localName === 'style' && (node.children.length || external.test(node.textContent ?? ''))) return false
    for (const attr of node.attributes) {
      if (/^(?:on|href$|src$|base$)/i.test(attr.localName) || external.test(attr.value)) return false
    }
  }
  return true
}
