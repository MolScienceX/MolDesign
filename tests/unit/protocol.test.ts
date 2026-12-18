import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  net: {},
  protocol: {},
}))

import { resolveRendererPath } from '../../shells/electron/main/protocol'

const rendererDistDir = path.resolve('dist/renderer')

describe('resolveRendererPath', () => {
  it('resolves files inside the renderer output directory', () => {
    expect(resolveRendererPath(rendererDistDir, 'app://moldesign/index.html')).toBe(
      path.join(rendererDistDir, 'index.html'),
    )
    expect(resolveRendererPath(rendererDistDir, 'app://moldesign/assets/app.js')).toBe(
      path.join(rendererDistDir, 'assets', 'app.js'),
    )
  })

  it('rejects paths outside the renderer output directory', () => {
    expect(
      resolveRendererPath(rendererDistDir, 'app://moldesign/%2e%2e%2fsecret.txt'),
    ).toBeNull()
    expect(
      resolveRendererPath(rendererDistDir, 'app://moldesign/%5c..%5csecret.txt'),
    ).toBeNull()
  })

  it('rejects malformed paths and null bytes', () => {
    expect(resolveRendererPath(rendererDistDir, 'app://moldesign/%E0%A4%A')).toBeNull()
    expect(resolveRendererPath(rendererDistDir, 'app://moldesign/%00.txt')).toBeNull()
  })
})
