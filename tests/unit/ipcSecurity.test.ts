import { describe, expect, it } from 'vitest'
import { isTrustedRendererUrl } from '../../shells/electron/main/ipcSecurity'

describe('renderer URL trust boundary', () => {
  it('接受生产应用源和开发服务器同源页面', () => {
    expect(isTrustedRendererUrl('app://moldesign/index.html')).toBe(true)
    expect(isTrustedRendererUrl('http://localhost:5173/', 'http://localhost:5173')).toBe(true)
    expect(isTrustedRendererUrl('http://localhost:5173/src/main.tsx', 'http://localhost:5173')).toBe(true)
  })

  it('拒绝其他主机、用户信息伪装和无效地址', () => {
    expect(isTrustedRendererUrl('app://moldesign.evil/index.html')).toBe(false)
    expect(isTrustedRendererUrl('http://localhost:5173@evil.example/', 'http://localhost:5173')).toBe(false)
    expect(isTrustedRendererUrl('https://localhost:5173/', 'http://localhost:5173')).toBe(false)
    expect(isTrustedRendererUrl('not a url')).toBe(false)
  })
})
