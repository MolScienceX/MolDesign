const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export function decodeBase64(content: string, maxBytes: number): Buffer {
  if (!BASE64_PATTERN.test(content)) {
    throw new TypeError('二进制文件内容不是有效的 base64')
  }
  const decoded = Buffer.from(content, 'base64')
  if (decoded.length > maxBytes) {
    throw new Error('文件超过大小限制')
  }
  return decoded
}
