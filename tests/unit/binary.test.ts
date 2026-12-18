import { describe, expect, it } from 'vitest'
import { decodeBase64 } from '../../shells/electron/main/binary'

describe('base64 decoding', () => {
  it('保留二进制内容', () => {
    const bytes = Buffer.from([0, 1, 2, 127, 128, 255])
    expect(decodeBase64(bytes.toString('base64'), 100)).toEqual(bytes)
  })

  it('拒绝无效格式和超限输入', () => {
    expect(() => decodeBase64('abc', 100)).toThrow('有效的 base64')
    expect(() => decodeBase64('!!!!', 100)).toThrow('有效的 base64')
    expect(() => decodeBase64('AA==', 0)).toThrow('大小限制')
  })
})
