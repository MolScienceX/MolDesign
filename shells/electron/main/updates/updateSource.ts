/**
 * 内置的更新源和验签公钥，随安装包一起发布。正式的 HTTPS 源和生产公钥由发布负责人在这里写入。
 * 任一项是空串时更新功能不可用，程序一次请求都不发。
 * baseUrl 须是不带用户名、密码、查询串和片段的 HTTPS 地址，并以 / 结尾，清单和安装包按固定文件名在它下面取。
 * 公钥只认 32 字节原始 Ed25519 公钥的 base64；私钥只在发布端，不进仓库。
 */
export const builtinUpdateSource: Readonly<{ baseUrl: string; publicKey: string }> = Object.freeze({
  baseUrl: '',
  publicKey: '',
})
