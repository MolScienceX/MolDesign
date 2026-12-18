export type UpdateChannel = 'latest' | 'test'
export type WindowsArchitecture = 'x64' | 'ia32' | 'arm64'
export type StableVersion = [major: number, minor: number, patch: number]

/** 已验证的更新清单里允许出现的全部字段；releasedAt、releaseNotes 可选。 */
export interface UpdateManifestRecord {
  format: number
  product: string
  channel: UpdateChannel
  version: string
  arch: WindowsArchitecture
  file: { name: string; size: number; sha512: string }
  releasedAt?: string
  releaseNotes?: string
}

export declare const UPDATE_MANIFEST_FORMAT: 1
export declare const UPDATE_PRODUCT: 'MolDesign'
export declare const UPDATE_CHANNELS: readonly UpdateChannel[]
export declare const WINDOWS_ARCHITECTURES: readonly WindowsArchitecture[]
export declare const MAX_MANIFEST_BYTES: number
/** 安装包大小的上限。签署端在读之前就拒绝超限的包，验签端拒绝 size 超过它的清单。 */
export declare const MAX_INSTALLER_BYTES: number
/** 签名文件：88 字节 base64，末尾至多一个 LF 或 CRLF。 */
export declare const MAX_SIGNATURE_BYTES: 90
export declare const MAX_RELEASE_NOTES_LENGTH: number
export declare const ED25519_PUBLIC_KEY_BASE64: RegExp
export declare const ED25519_SIGNATURE_BASE64: RegExp
export declare const SHA512_HEX: RegExp
export declare const RELEASED_AT: RegExp

export declare function parseStableVersion(version: unknown): StableVersion | undefined
export declare function isStableVersion(version: unknown): version is string
export declare function compareStableVersions(left: string, right: string): -1 | 0 | 1
export declare function installerFileName(version: string, arch: string): string
export declare function parseInstallerFileName(name: unknown): { version: string; arch: WindowsArchitecture } | undefined
export declare function updateManifestFileName(channel: UpdateChannel): string
export declare function updateSignatureFileName(channel: UpdateChannel): string
/** 同目录同通道的写入锁文件名。 */
export declare function updateLockFileName(channel: UpdateChannel): string
export declare function normalizeReleaseNotes(text: string): string
export declare function isReleaseNotesAcceptable(text: unknown): text is string
export declare function isReleasedAtAcceptable(text: unknown): text is string
export declare function isPublicKeyBase64(text: unknown): text is string
export declare function ed25519PublicKeyFingerprint(publicKeyBase64: string): string
/** 读取任意输入里的同名字段并按固定顺序写出；file 不是对象时原样保留。 */
export declare function serializeUpdateManifest(manifest: UpdateManifestRecord | Record<string, unknown>): string
