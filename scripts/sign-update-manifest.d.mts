import type { KeyObject } from 'node:crypto'
import type { UpdateChannel, UpdateManifestRecord, WindowsArchitecture } from '../shared/updateManifestFormat.mjs'

export interface UpdateSigningOptions {
  /** 发布端的 Ed25519 私钥；由调用方从外部文件读入，工具不生成、不打印。 */
  privateKey: KeyObject
  /** 最终安装包的路径，文件名须为 MolDesign-<版本>-<架构>.exe。 */
  installer: string
  /** 默认 latest。 */
  channel?: UpdateChannel
  /** 默认取自安装包文件名；给出时必须与文件名一致。 */
  version?: string
  /** 默认取自安装包文件名；给出时必须与文件名一致。 */
  arch?: WindowsArchitecture
  /** 写入清单的更新说明；换行统一为 LF，首尾空白去掉，空白串视为没有。 */
  releaseNotes?: string
  /** 发布时间，UTC 的 YYYY-MM-DDTHH:MM:SSZ；默认取当前时间。 */
  releasedAt?: string
}

export interface SignedUpdateManifest {
  manifest: UpdateManifestRecord
  /** 清单文件的原始字节，签名就是对它计算的。 */
  manifestBytes: Buffer
  /** 64 字节 Ed25519 签名。 */
  signature: Buffer
  /** 签名文件的内容：base64 加一个换行。 */
  signatureText: string
  /** 与私钥对应的 32 字节原始公钥的 base64。 */
  publicKeyBase64: string
  /** SHA256: 前缀的公钥指纹。 */
  publicKeyFingerprint: string
}

/** 写文件用到的操作；默认实现直接操作文件系统，单测用替身观察某一步或制造失败。 */
export interface UpdateManifestWriter {
  /** 以独占创建取得同目录同通道的锁：创建成功返回 true；锁已存在返回 false；其他错误照常抛出。 */
  createLock(target: string, contents: string): Promise<boolean>
  exists(target: string): Promise<boolean>
  /** 独占创建临时文件并落盘：名字已被占用时拒绝，不动已有文件；写到一半失败时清理自己创建的文件。 */
  writeTemporaryFile(target: string, bytes: Uint8Array): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(target: string): Promise<void>
}

/** 默认的写入实现。要在某一步观察或挂起时以它为底派生，其余步骤仍走真实文件系统。 */
export declare const defaultUpdateManifestWriter: UpdateManifestWriter

export interface UpdateSignSummary {
  product: string
  channel: UpdateChannel
  version: string
  arch: WindowsArchitecture
  file: { name: string; size: number; sha512: string }
  publicKeyFingerprint: string
  manifestPath: string
  signaturePath: string
}

/** 参数、输入或写入过程中的可预期错误；信息里不含私钥内容。 */
export declare class UpdateSignError extends Error {}

export declare function signUpdateManifest(options: UpdateSigningOptions): Promise<SignedUpdateManifest>
export declare function writeUpdateManifestFiles(
  outputDirectory: string,
  channel: UpdateChannel,
  manifestBytes: Uint8Array,
  signatureText: string,
  io?: UpdateManifestWriter,
): Promise<void>
export declare function run(argv: string[]): Promise<UpdateSignSummary>
