import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { offerView, takeView } from '../../shells/electron/main/pluginView'

it('rebuilds a single-use sandbox document from the verified script, disregarding the supplied policy', async () => {
  const html = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src *"><style>a{}</style><div id="root"></div><script>void 1</script>'
  const request = offerView(html)
  const result = takeView(request)!
  const policy = result.headers.get('content-security-policy')!
  expect(policy).toContain("script-src 'sha256-" + createHash('sha256').update('void 1').digest('base64') + "'")
  expect(policy).toContain('sandbox allow-scripts')
  expect(policy).toContain("connect-src 'none'")
  expect(await result.text()).not.toContain('default-src *')
  expect(takeView(request)).toBeUndefined()
  for (const invalid of [html + '<script>0</script>', html.replace('a{}', '</style><iframe>'), html.replace('void 1', '</SCRIPT>')]) {
    expect(() => offerView(invalid)).toThrow()
  }
})
