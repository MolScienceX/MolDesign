import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import {
  MAX_INSTALLER_BYTES,
  MAX_MANIFEST_BYTES,
  MAX_SIGNATURE_BYTES,
  SHA512_HEX,
  UPDATE_CHANNELS,
  UPDATE_MANIFEST_FORMAT,
  WINDOWS_ARCHITECTURES,
  compareStableVersions,
  ed25519PublicKeyFingerprint,
  installerFileName,
  isPublicKeyBase64,
  isReleasedAtAcceptable,
  isReleaseNotesAcceptable,
  isStableVersion,
  serializeUpdateManifest,
  type UpdateChannel,
  type WindowsArchitecture,
} from '../../../../shared/updateManifestFormat.mjs'

/**
 * Windows 更新清单的验证模块（B7-01C）。清单的字段、编码和文件名约定见
 * shared/updateManifestFormat.mjs。
 *
 * 信任模型：信任根只有调用方传入的预置公钥，它来自安装包，不能来自更新源或清单。模块先对
 * 清单的原始字节验签，再解析验签通过的那份字节；签名、书写形式、字段、产品、通道、架构任何
 * 一处不符都抛 UpdateManifestError，调用方按「没有可用更新」处理，不下载。
 *
 * 给主进程后端（B7-01D）的调用方式：
 *
 *   const update = VerifiedUpdate.verify({ manifest, signature }, { publicKey, product, channel, arch, currentVersion })
 *   if (!update.isNewer) return undefined                // 同版或旧版：一次下载都不能发起
 *   // 下载地址只能由已配置的受控源基址和已验签的文件名组成，见 resolveUpdateFileUrl。
 *   await update.verifyFile(downloadedPath)              // 下载完成后
 *   await update.verifyFile(downloadedPath)              // 执行安装前对同一个缓存包再核一次，文件被换即抛 UpdateFileError
 *   // 安装前还要读取安装包的实际产品版本并与 update.version 比对，本模块不做这件事。
 *
 * manifest 与 signature 是从更新源取回的 <channel>.json、<channel>.json.sig 的原始字节，不解码、
 * 不改写。取回时后端要分别限制大小：清单不超过 MAX_MANIFEST_BYTES，签名不超过 MAX_SIGNATURE_BYTES，
 * 安装包不超过 MAX_INSTALLER_BYTES。安装包的大小要在下载过程中限制，不能等下载完再拒绝。
 *
 * 只有 VerifiedUpdate.verify 能造出 VerifiedUpdate，也只有它能核对安装包文件；清单里的版本、文件名、
 * 大小和摘要因此始终是同一份已验签的内容。
 *
 * 本模块不取网络、不读产品版本、不执行安装，这三件事由后端接入。
 */

export interface UpdateManifestInput {
  /** 清单文件的原始字节。 */
  manifest: Uint8Array
  /** 签名文件的原始字节；签名文件缺失时传 undefined 或空字节，会被拒绝。 */
  signature?: Uint8Array | null
}

export interface UpdateExpectation {
  /** 应用预置的 Ed25519 公钥：32 字节原始公钥的 base64。 */
  publicKey: string
  product: string
  channel: UpdateChannel
  arch: WindowsArchitecture
  /** 当前运行版本的稳定版版本号；只有比它高的版本才算更新。 */
  currentVersion: string
}

/** 已验签清单的内容，运行时已冻结。 */
export interface VerifiedManifest {
  readonly format: typeof UPDATE_MANIFEST_FORMAT
  readonly product: string
  readonly channel: UpdateChannel
  readonly version: string
  readonly arch: WindowsArchitecture
  readonly file: { readonly name: string; readonly size: number; readonly sha512: string }
  readonly releasedAt?: string
  readonly releaseNotes?: string
}

/** 一次文件复验的结果；path 是解析后的绝对路径。 */
export interface VerifiedInstallerFile {
  readonly path: string
  readonly size: number
  readonly sha512: string
  readonly verifiedAt: number
}

export type UpdateManifestRejectReason =
  | 'manifest-missing'
  | 'manifest-too-large'
  | 'signature-missing'
  | 'invalid-signature'
  | 'invalid-encoding'
  | 'invalid-json'
  | 'non-canonical'
  | 'unknown-field'
  | 'missing-field'
  | 'unsupported-format'
  | 'product-mismatch'
  | 'channel-mismatch'
  | 'arch-mismatch'
  | 'file-name-mismatch'
  | 'invalid-field'

export type UpdateFileRejectReason = 'not-found' | 'not-a-file' | 'unreadable' | 'size-mismatch' | 'digest-mismatch'

export class UpdateManifestError extends Error {
  readonly reason: UpdateManifestRejectReason

  constructor(reason: UpdateManifestRejectReason, detail?: string) {
    super(`更新清单被拒绝（${reason}）${detail ? `：${detail}` : ''}`)
    this.name = 'UpdateManifestError'
    this.reason = reason
  }
}

export class UpdateFileError extends Error {
  readonly reason: UpdateFileRejectReason

  constructor(file: string, reason: UpdateFileRejectReason, detail?: string) {
    super(`安装包文件核对失败（${reason}）：${file}${detail ? `，${detail}` : ''}`)
    this.name = 'UpdateFileError'
    this.reason = reason
  }
}

const REQUIRED_MANIFEST_KEYS = ['format', 'product', 'channel', 'version', 'arch', 'file'] as const
const OPTIONAL_MANIFEST_KEYS = ['releasedAt', 'releaseNotes'] as const
const FILE_KEYS = ['name', 'size', 'sha512'] as const
/** Ed25519 公钥的 SPKI DER 前缀，后面接 32 字节原始公钥。 */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord => typeof value === 'object' && value !== null && !Array.isArray(value)
const isChannel = (value: unknown): value is UpdateChannel => UPDATE_CHANNELS.includes(value as UpdateChannel)
const isArchitecture = (value: unknown): value is WindowsArchitecture => WINDOWS_ARCHITECTURES.includes(value as WindowsArchitecture)
const strictUtf8 = (bytes: Uint8Array): string => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
const toBuffer = (bytes: Uint8Array): Buffer => Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** 多出任何字段都拒绝，包括 __proto__ 这类 JSON 解析后会成为自有属性的键。 */
function requireExactKeys(record: UnknownRecord, required: readonly string[], optional: readonly string[], where: string): void {
  for (const key of Object.keys(record)) {
    if (!required.includes(key) && !optional.includes(key)) {
      throw new UpdateManifestError('unknown-field', `${where}出现不认识的字段「${key}」`)
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(record, key)) throw new UpdateManifestError('missing-field', `${where}缺少字段「${key}」`)
  }
}

export function ed25519Key(publicKey: string) {
  if (!isPublicKeyBase64(publicKey)) throw new TypeError('Invalid Ed25519 key')
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKey, 'base64')]), format: 'der', type: 'spki' })
}

export function authenticBytes(key: KeyObject, data: Uint8Array, signature: Uint8Array) {
  return key.asymmetricKeyType === 'ed25519' && signature.length === 64 && verify(null, data, key, signature)
}

function pinnedKey(expected: UpdateExpectation): { key: KeyObject; fingerprint: string } {
  if (!isPublicKeyBase64(expected.publicKey)) throw new TypeError('预置公钥必须是 32 字节原始 Ed25519 公钥的 base64')
  const key = ed25519Key(expected.publicKey)
  if (key.asymmetricKeyType !== 'ed25519') throw new TypeError('预置公钥不是 Ed25519 公钥')
  return { key, fingerprint: ed25519PublicKeyFingerprint(expected.publicKey) }
}

function checkExpectation(expected: UpdateExpectation): void {
  if (typeof expected.product !== 'string' || expected.product.length === 0) throw new TypeError('预期的产品名不能为空')
  if (!UPDATE_CHANNELS.includes(expected.channel)) throw new TypeError(`不支持的更新通道：${String(expected.channel)}`)
  if (!WINDOWS_ARCHITECTURES.includes(expected.arch)) throw new TypeError(`不支持的 Windows 架构：${String(expected.arch)}`)
  if (!isStableVersion(expected.currentVersion)) throw new TypeError(`当前版本不是稳定版版本号：${String(expected.currentVersion)}`)
}

function parseSignature(bytes: Uint8Array): Buffer {
  let text: string
  try {
    text = strictUtf8(bytes)
  } catch {
    throw new UpdateManifestError('invalid-signature', '签名文件不是文本')
  }
  // 签名文件是签署工具写出的一行 base64；允许末尾多一个换行，其余写法都拒绝。
  const match = /^([A-Za-z0-9+/]{86}==)(?:\r\n|\n)?$/.exec(text)
  if (!match) throw new UpdateManifestError('invalid-signature', '签名文件不是 Ed25519 签名的 base64')
  const signature = Buffer.from(match[1], 'base64')
  if (signature.length !== 64 || signature.toString('base64') !== match[1]) {
    throw new UpdateManifestError('invalid-signature', '签名文件不是 Ed25519 签名的 base64')
  }
  return signature
}

function readManifest(input: UnknownRecord, expected: UpdateExpectation): VerifiedManifest {
  requireExactKeys(input, REQUIRED_MANIFEST_KEYS, OPTIONAL_MANIFEST_KEYS, '清单')
  if (input.format !== UPDATE_MANIFEST_FORMAT) throw new UpdateManifestError('unsupported-format', `format 为 ${JSON.stringify(input.format)}`)
  if (input.product !== expected.product) throw new UpdateManifestError('product-mismatch', `产品为 ${JSON.stringify(input.product)}`)
  if (!isChannel(input.channel) || input.channel !== expected.channel) {
    throw new UpdateManifestError('channel-mismatch', `通道为 ${JSON.stringify(input.channel)}`)
  }
  if (!isStableVersion(input.version)) throw new UpdateManifestError('invalid-field', `version 为 ${JSON.stringify(input.version)}`)
  if (!isArchitecture(input.arch) || input.arch !== expected.arch) {
    throw new UpdateManifestError('arch-mismatch', `架构为 ${JSON.stringify(input.arch)}`)
  }
  if (!isRecord(input.file)) throw new UpdateManifestError('invalid-field', 'file 不是对象')
  requireExactKeys(input.file, FILE_KEYS, [], '清单的 file ')
  const { name, size, sha512 } = input.file
  const expectedName = installerFileName(input.version, input.arch)
  if (typeof name !== 'string' || name !== expectedName) {
    throw new UpdateManifestError('file-name-mismatch', `文件名为 ${JSON.stringify(name)}，应为 ${expectedName}`)
  }
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > MAX_INSTALLER_BYTES) {
    throw new UpdateManifestError('invalid-field', `size 为 ${JSON.stringify(size)}`)
  }
  if (typeof sha512 !== 'string' || !SHA512_HEX.test(sha512)) throw new UpdateManifestError('invalid-field', 'sha512 不是 128 位小写十六进制')
  if (input.releasedAt !== undefined && !isReleasedAtAcceptable(input.releasedAt)) {
    throw new UpdateManifestError('invalid-field', `releasedAt 为 ${JSON.stringify(input.releasedAt)}`)
  }
  if (input.releaseNotes !== undefined && !isReleaseNotesAcceptable(input.releaseNotes)) {
    throw new UpdateManifestError('invalid-field', 'releaseNotes 为空、过长或含控制字符')
  }
  const record: VerifiedManifest = {
    format: UPDATE_MANIFEST_FORMAT,
    product: input.product,
    channel: input.channel,
    version: input.version,
    arch: input.arch,
    file: { name, size, sha512 },
    ...(input.releasedAt === undefined ? {} : { releasedAt: input.releasedAt }),
    ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
  }
  Object.freeze(record.file)
  return Object.freeze(record)
}

/** 流式读取整个文件并计算 SHA-512；先比对大小，读完后再次核对读到的字节数。 */
async function digestInstaller(file: string, expectedSize: number): Promise<string> {
  let handle: FileHandle
  try {
    handle = await open(file, 'r')
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not-found' : 'unreadable'
    throw new UpdateFileError(file, reason)
  }
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) throw new UpdateFileError(file, 'not-a-file')
    if (stats.size !== expectedSize) throw new UpdateFileError(file, 'size-mismatch', `实际 ${stats.size} 字节，清单 ${expectedSize} 字节`)
    const hash = createHash('sha512')
    let size = 0
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk)
      size += chunk.length
    }
    if (size !== expectedSize) throw new UpdateFileError(file, 'size-mismatch', `读取期间长度变为 ${size} 字节`)
    return hash.digest('hex')
  } catch (error) {
    if (error instanceof UpdateFileError) throw error
    throw new UpdateFileError(file, 'unreadable')
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/** 只有本模块持有的构造凭证：运行时也无法绕过 verify 造出 VerifiedUpdate。 */
const VERIFIED = Symbol('VerifiedUpdate')

export class VerifiedUpdate {
  private constructor(token: typeof VERIFIED, private readonly record: VerifiedManifest, readonly keyFingerprint: string, readonly currentVersion: string) {
    if (token !== VERIFIED) throw new TypeError('VerifiedUpdate 只能由 VerifiedUpdate.verify 创建')
  }

  /**
   * 验证更新源取回的清单和签名。任何一处不符都抛 UpdateManifestError；预期值本身不合法时抛
   * TypeError，那是构建或配置错误，不是更新失败。
   */
  static verify(input: UpdateManifestInput, expected: UpdateExpectation): VerifiedUpdate {
    checkExpectation(expected)
    const { key, fingerprint } = pinnedKey(expected)
    if (!(input.manifest instanceof Uint8Array) || input.manifest.byteLength === 0) throw new UpdateManifestError('manifest-missing')
    const manifest = toBuffer(input.manifest)
    if (manifest.length > MAX_MANIFEST_BYTES) throw new UpdateManifestError('manifest-too-large', `${manifest.length} 字节`)
    const signature = input.signature && input.signature.byteLength > 0 ? toBuffer(input.signature) : undefined
    if (!signature) throw new UpdateManifestError('signature-missing')
    // 先按长度拒绝，再解码：合法的签名文件至多 90 字节（88 字节 base64，末尾至多一个 LF 或 CRLF）。
    if (signature.byteLength > MAX_SIGNATURE_BYTES) {
      throw new UpdateManifestError('invalid-signature', `签名文件 ${signature.byteLength} 字节，超过 ${MAX_SIGNATURE_BYTES} 字节`)
    }
    const signatureBytes = parseSignature(signature)
    let authentic = false
    try {
      authentic = authenticBytes(key, manifest, signatureBytes)
    } catch {
      authentic = false
    }
    if (!authentic) throw new UpdateManifestError('invalid-signature')

    // 以下只处理验签通过的那份字节。
    let text: string
    try {
      text = strictUtf8(manifest)
    } catch {
      throw new UpdateManifestError('invalid-encoding', '清单不是合法的 UTF-8')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new UpdateManifestError('invalid-json')
    }
    if (!isRecord(parsed)) throw new UpdateManifestError('invalid-json')
    const record = readManifest(parsed, expected)
    // 清单还必须与签署工具的书写形式逐字节相同：重复键、转义写法、空白或字段顺序不同都拒绝，
    // 保证这里读到的内容与任何别的 JSON 解析器读到的一致。
    if (serializeUpdateManifest(parsed) !== text) throw new UpdateManifestError('non-canonical')
    return new VerifiedUpdate(VERIFIED, record, fingerprint, expected.currentVersion)
  }

  /** 已验签的清单内容，已冻结。 */
  get manifest(): VerifiedManifest {
    return this.record
  }

  get product(): string { return this.record.product }
  get channel(): UpdateChannel { return this.record.channel }
  get version(): string { return this.record.version }
  get arch(): WindowsArchitecture { return this.record.arch }
  get releaseNotes(): string | undefined { return this.record.releaseNotes }
  /** 安装包文件名，固定为 MolDesign-<version>-<arch>.exe。 */
  get fileName(): string { return this.record.file.name }
  get fileSize(): number { return this.record.file.size }
  get fileSha512(): string { return this.record.file.sha512 }

  /** 清单版本是否高于校验时传入的当前版本；只有为 true 才可进入下载。 */
  get isNewer(): boolean {
    return compareStableVersions(this.record.version, this.currentVersion) > 0
  }

  newerThan(version: string): boolean {
    return compareStableVersions(this.record.version, version) > 0
  }

  /**
   * 把已验签的清单绑定到磁盘上的实际文件：重新读取整个文件，核对大小和 SHA-512。下载完成后
   * 与执行安装前各调用一次，文件被替换、截断或改写都会抛 UpdateFileError。
   */
  async verifyFile(file: string): Promise<VerifiedInstallerFile> {
    const absolute = path.resolve(file)
    const sha512 = await digestInstaller(absolute, this.record.file.size)
    if (sha512 !== this.record.file.sha512) throw new UpdateFileError(absolute, 'digest-mismatch')
    return Object.freeze({ path: absolute, size: this.record.file.size, sha512, verifiedAt: Date.now() })
  }
}

/** 签名通过、字段匹配之后仍不代表要下载；调用方用 isNewer 判断。 */
export function verifyUpdateManifest(input: UpdateManifestInput, expected: UpdateExpectation): VerifiedUpdate {
  return VerifiedUpdate.verify(input, expected)
}

/**
 * 安装包的下载地址：已配置的受控源基址加清单里的文件名。基址必须是纯 HTTPS 地址（没有用户名、
 * 密码、查询串或片段），以 / 结尾；地址只来自本地配置和已验签的文件名，清单无法指定别处。
 */
export function resolveUpdateFileUrl(baseUrl: string | URL, update: VerifiedUpdate): URL {
  if (!(update instanceof VerifiedUpdate)) throw new TypeError('下载地址只能为已验签的更新清单生成')
  const base = new URL(baseUrl)
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new TypeError('更新源基址必须是不带用户名、密码、查询串和片段的 HTTPS 地址')
  }
  if (!base.pathname.endsWith('/')) throw new TypeError('更新源基址必须以 / 结尾')
  const url = new URL(update.fileName, base)
  if (url.origin !== base.origin || url.pathname !== `${base.pathname}${update.fileName}`) {
    throw new TypeError('安装包地址落在更新源基址之外')
  }
  return url
}

export { ed25519PublicKeyFingerprint as updateKeyFingerprint }
