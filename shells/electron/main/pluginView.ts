import { createHash, randomUUID } from 'node:crypto'
import { Script } from 'node:vm'

const pending = new Map<string, Response>()
export const viewRoot = '/__nmr-view/'

// Only the two verified resources are copied. The host supplies all markup,
// navigation restrictions and response headers, including an opaque origin.
function resources(html: string) {
  const match = /^<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="[^"]*"><style>(.*?)<\/style><div id="root"><\/div><script>(.*)<\/script>$/s.exec(html)
  if (!match || !match[1] || !match[2] || /<\/style/i.test(match[1]) || /<\/script/i.test(match[2])) throw new Error('view')
  return { style: match[1], code: match[2].replace(/\r\n?/g, '\n') }
}

// Compile only. Never execute plugin code in the main process.
export function preflight(files: Record<string, Uint8Array>) {
  const decode = (name: string) => new TextDecoder('utf-8', { fatal: true }).decode(files[name])
  new Script(resources(decode('molspect.html')).code)
  new Script(decode('predict.js'))
  for (const name of ['h1.hose.json', 'c13.hose.json']) {
    const db = JSON.parse(decode(name))
    if (!Array.isArray(db) || !db.length || !db.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
      throw new Error('database')
    }
  }
}

export function offerView(html: string) {
  const { style, code } = resources(html)
  const digest = createHash('sha256').update(code).digest('base64')
  const policy = "sandbox allow-scripts; default-src 'none'; script-src 'sha256-" + digest +
    "'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"
  const id = viewRoot + randomUUID()
  if (pending.size >= 32) throw new Error('busy')
  pending.set(id, new Response('<!doctype html><meta charset="utf-8"><style>' + style +
    '</style><div id="root"></div><script>' + code + '</script>', { headers: {
    'Content-Security-Policy': policy, 'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  } }))
  setTimeout(() => pending.delete(id), 15000).unref()
  return id
}

export function takeView(path: string) {
  const response = pending.get(path)
  pending.delete(path)
  return response
}
