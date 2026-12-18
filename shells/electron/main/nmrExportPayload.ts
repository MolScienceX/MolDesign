/**
 * B7-09B-R2：结果窗图像导出的载荷校验。
 *
 * 这里只做“文件头/长度”级校验，不做完整 SVG XML 或 PNG 结构解析：
 * - SVG 为文本，调用方检查 `<svg` 前缀与 UTF-8 大小；
 * - PNG 先按 Base64 字符长度挡住超大输入，再解码，再检查实际字节数与 8 字节签名。
 */
export const MAX_NMR_IMAGE_BYTES = 32 * 1024 * 1024

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** 解码前限制：Base64 字符上限（按 3 字节→4 字符换算，留少量空白余量）。 */
export function assertBase64WithinLimit(content: string, maxBytes = MAX_NMR_IMAGE_BYTES): void {
  const maxCharacters = Math.ceil(maxBytes / 3) * 4 + 8
  if (content.length > maxCharacters) throw new Error('PNG 导出超过大小限制')
}

/** 解码并校验 PNG 签名；超大输入在解码前即被拒绝。 */
export function decodePngPayload(content: string, maxBytes = MAX_NMR_IMAGE_BYTES): Buffer {
  assertBase64WithinLimit(content, maxBytes)
  const bytes = Buffer.from(content, 'base64')
  if (bytes.length > maxBytes) throw new Error('PNG 导出超过大小限制')
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error('导出内容不是 PNG')
  }
  return bytes
}
