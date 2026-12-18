import { describe, expect, it } from 'vitest'
import { assertBase64WithinLimit, decodePngPayload } from '../../shells/electron/main/nmrExportPayload'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00])
const base64 = (bytes: Buffer) => bytes.toString('base64')

describe('结果窗 PNG 导出载荷校验（B7-09B-R2）', () => {
  it('合法 PNG 签名通过，并返回实际字节', () => {
    const bytes = decodePngPayload(base64(PNG), 1024)
    expect(bytes.equals(PNG)).toBe(true)
  })

  it('Base64 输入超过字符上限时在解码前拒绝', () => {
    // maxBytes=3 → 字符上限 4+8=12；14 个字符应在解码前被拒绝。
    expect(() => assertBase64WithinLimit('A'.repeat(14), 3)).toThrow('超过大小限制')
    expect(() => decodePngPayload('A'.repeat(14), 3)).toThrow('超过大小限制')
  })

  it('解码后的实际字节超过上限时拒绝', () => {
    // 字符数在 12 以内，解码后 12 字节 > 4 字节上限。
    expect(() => decodePngPayload(base64(PNG), 4)).toThrow('超过大小限制')
  })

  it('文件头不是 PNG 时拒绝（仅前缀校验，不做完整格式解析）', () => {
    expect(() => decodePngPayload(base64(Buffer.from('not a png')), 1024)).toThrow('不是 PNG')
    expect(() => decodePngPayload(base64(Buffer.from([0x89, 0x50])), 1024)).toThrow('不是 PNG')
  })
})
