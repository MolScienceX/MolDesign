import { createHash } from 'node:crypto'

/**
 * Windows 更新清单的格式约定（B7-01C）。
 *
 * 发布端签署工具（scripts/sign-update-manifest.mjs）、主进程验证模块
 * （shells/electron/main/updates/updateManifest.ts）和单测共用这一份定义。字段、编码或文件名
 * 约定要变时只改这里，并递增 UPDATE_MANIFEST_FORMAT。
 *
 * 清单是 UTF-8 JSON，不带 BOM，两个空格缩进，末尾一个换行，字段顺序固定：
 *
 *   {
 *     "format": 1,
 *     "product": "MolDesign",
 *     "channel": "latest",
 *     "version": "1.10.3",
 *     "arch": "x64",
 *     "file": { "name": "MolDesign-1.10.3-x64.exe", "size": 123456789, "sha512": "<128 位小写十六进制>" },
 *     "releasedAt": "2026-12-05T06:00:00Z",
 *     "releaseNotes": "……"
 *   }
 *
 * - format、product、channel、version、arch、file 必填；releasedAt、releaseNotes 可选。验证方拒绝
 *   任何其他字段，所以清单里不能出现地址、备用文件、公钥这类能改变下载目标或信任根的内容。
 * - file 只有一个，name 固定为 `MolDesign-<version>-<arch>.exe`（与 electron-builder 的
 *   artifactName 相同），没有目录部分。size 是十进制整数字节数，sha512 是文件 SHA-512 的小写十六进制。
 * - version 是稳定版三段版本号，每段不超过 65535，没有前导零、预发布后缀或构建元数据。
 * - channel 取 latest 或 test；arch 取 x64、ia32、arm64。
 * - 签名对清单文件的原始字节计算（Ed25519），不包括签名单独存放：base64 文本，末尾一个换行。
 *   签名文件至多 90 字节，验证时先按长度拒绝，再解码。
 * - 更新源上的文件名只由通道决定：<channel>.json 与 <channel>.json.sig。
 * - 签署工具写这两个文件时先独占创建同目录的 <channel>.json.lock，同一通道同一时刻只有一个写入者。
 *   锁只在签署期间存在，不上传。
 * - 公钥是 32 字节原始 Ed25519 公钥的 base64；公钥指纹是 SHA-256 后的 base64（去掉填充），带
 *   `SHA256:` 前缀，便于日志和发布记录核对。
 */

export const UPDATE_MANIFEST_FORMAT = 1

/** 清单的 product 字段和安装包文件名前缀；与 shared/branding.ts 的 ENGLISH_PRODUCT_NAME 相同。 */
export const UPDATE_PRODUCT = 'MolDesign'

export const UPDATE_CHANNELS = Object.freeze(['latest', 'test'])

/** electron-builder 的 ${arch} 取值；Windows 安装包只有这三种。 */
export const WINDOWS_ARCHITECTURES = Object.freeze(['x64', 'ia32', 'arm64'])

export const MAX_MANIFEST_BYTES = 32_768
/** 安装包大小的上限。签署端在读之前就拒绝超限的包，验签端拒绝 size 超过它的清单。 */
export const MAX_INSTALLER_BYTES = 2 ** 32
/** 签名文件：88 字节 base64，末尾至多一个 LF 或 CRLF。 */
export const MAX_SIGNATURE_BYTES = 90
export const MAX_RELEASE_NOTES_LENGTH = 2048

export const ED25519_PUBLIC_KEY_BASE64 = /^[A-Za-z0-9+/]{43}=$/
export const ED25519_SIGNATURE_BASE64 = /^[A-Za-z0-9+/]{86}==$/
export const SHA512_HEX = /^[0-9a-f]{128}$/
export const RELEASED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

const STABLE_VERSION = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/
const INSTALLER_FILE_NAME = new RegExp(`^${UPDATE_PRODUCT}-(\\d+\\.\\d+\\.\\d+)-(${WINDOWS_ARCHITECTURES.join('|')})\\.exe$`)
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/

function isObjectLike(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 解析稳定版版本号；格式不对或某一段超过 65535 时返回 undefined。 */
export function parseStableVersion(version) {
  if (typeof version !== 'string') return undefined
  const match = STABLE_VERSION.exec(version)
  if (!match) return undefined
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])]
  return parts.every((part) => part <= 65535) ? parts : undefined
}

export function isStableVersion(version) {
  return parseStableVersion(version) !== undefined
}

/** 逐段比较两个稳定版版本号；任一不是稳定版版本号时抛 TypeError。 */
export function compareStableVersions(left, right) {
  const a = parseStableVersion(left)
  const b = parseStableVersion(right)
  if (!a || !b) throw new TypeError(`不是稳定版版本号：${String(left)} / ${String(right)}`)
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1
  }
  return 0
}

/** 安装包文件名；版本号或架构不合法时抛 TypeError。 */
export function installerFileName(version, arch) {
  if (!isStableVersion(version)) throw new TypeError(`不是稳定版版本号：${String(version)}`)
  if (!WINDOWS_ARCHITECTURES.includes(arch)) throw new TypeError(`不支持的 Windows 架构：${String(arch)}`)
  return `${UPDATE_PRODUCT}-${version}-${arch}.exe`
}

/** 从符合约定的安装包文件名里取出版本号和架构；不符合时返回 undefined。 */
export function parseInstallerFileName(name) {
  if (typeof name !== 'string') return undefined
  const match = INSTALLER_FILE_NAME.exec(name)
  return match && isStableVersion(match[1]) ? { version: match[1], arch: match[2] } : undefined
}

export function updateManifestFileName(channel) {
  return `${channel}.json`
}

export function updateSignatureFileName(channel) {
  return `${channel}.json.sig`
}

/** 同目录同通道的写入锁文件名。签署工具用独占创建它来互斥，签署结束即删除。 */
export function updateLockFileName(channel) {
  return `${channel}.json.lock`
}

/** 更新说明：换行统一为 LF，去掉首尾空白。 */
export function normalizeReleaseNotes(text) {
  return text.replace(/\r\n?/g, '\n').trim()
}

/** 更新说明是否可以写进清单：长度不超过上限，除换行和制表符外没有控制字符，首尾没有空白。 */
export function isReleaseNotesAcceptable(text) {
  return typeof text === 'string' && text.length > 0 && text.length <= MAX_RELEASE_NOTES_LENGTH
    && normalizeReleaseNotes(text) === text && !CONTROL_CHARACTERS.test(text)
}

/** UTC 时间字符串是否为 `YYYY-MM-DDTHH:MM:SSZ` 且是真实存在的时刻。 */
export function isReleasedAtAcceptable(text) {
  if (typeof text !== 'string' || !RELEASED_AT.test(text)) return false
  const time = Date.parse(text)
  return Number.isFinite(time) && new Date(time).toISOString().replace('.000Z', 'Z') === text
}

/** 32 字节原始 Ed25519 公钥的 base64 是否规范（字符表、填充和末尾比特都与唯一写法一致）。 */
export function isPublicKeyBase64(text) {
  if (typeof text !== 'string' || !ED25519_PUBLIC_KEY_BASE64.test(text)) return false
  const decoded = Buffer.from(text, 'base64')
  return decoded.length === 32 && decoded.toString('base64') === text
}

/** 公钥指纹：`SHA256:` 加公钥原始 32 字节的 SHA-256 的 base64（去掉填充）。 */
export function ed25519PublicKeyFingerprint(publicKeyBase64) {
  if (!isPublicKeyBase64(publicKeyBase64)) throw new TypeError('Ed25519 公钥必须是 32 字节原始公钥的 base64')
  const digest = createHash('sha256').update(Buffer.from(publicKeyBase64, 'base64')).digest('base64')
  return `SHA256:${digest.replace(/=+$/, '')}`
}

/** 清单的唯一书写形式：固定字段顺序、两个空格缩进、末尾一个换行。签署前和验证时都用它。 */
export function serializeUpdateManifest(manifest) {
  const file = manifest.file
  const ordered = {
    format: manifest.format,
    product: manifest.product,
    channel: manifest.channel,
    version: manifest.version,
    arch: manifest.arch,
    file: isObjectLike(file) ? { name: file.name, size: file.size, sha512: file.sha512 } : file,
  }
  if (manifest.releasedAt !== undefined) ordered.releasedAt = manifest.releasedAt
  if (manifest.releaseNotes !== undefined) ordered.releaseNotes = manifest.releaseNotes
  return `${JSON.stringify(ordered, null, 2)}\n`
}
