import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  MAX_INSTALLER_BYTES,
  UPDATE_CHANNELS,
  UPDATE_MANIFEST_FORMAT,
  UPDATE_PRODUCT,
  WINDOWS_ARCHITECTURES,
  ed25519PublicKeyFingerprint,
  isReleaseNotesAcceptable,
  isReleasedAtAcceptable,
  normalizeReleaseNotes,
  parseInstallerFileName,
  serializeUpdateManifest,
  updateLockFileName,
  updateManifestFileName,
  updateSignatureFileName,
} from '../shared/updateManifestFormat.mjs'

/**
 * 发布端签署工具（B7-01C）：对最终的 Windows NSIS 安装包计算大小和 SHA-512，写出更新清单
 * <channel>.json 和独立签名 <channel>.json.sig。清单格式见 shared/updateManifestFormat.mjs。
 *
 *   node scripts/sign-update-manifest.mjs --key <私钥 PEM 文件> --installer <MolDesign-<版本>-<架构>.exe> --out <输出目录>
 *        [--channel latest|test] [--version <x.y.z>] [--arch x64|ia32|arm64]
 *        [--notes <更新说明> | --notes-file <文件>] [--released-at <YYYY-MM-DDTHH:MM:SSZ>]
 *
 * - 私钥只从 --key 指定的外部文件读取（未加密的 PKCS#8 PEM，Ed25519）。工具不生成密钥，不输出
 *   私钥内容，出错信息里也不带私钥。正式私钥不进仓库、安装包、更新源和日志。
 * - 版本号和架构默认取自安装包文件名；显式给出时必须与文件名一致。
 * - 安装包按流读取，不整个载入内存；超过大小上限的包在读之前就拒绝。
 * - 写出时先独占创建同目录的 <channel>.json.lock，同目录同通道同一时刻只有一个写入者。拿不到锁
 *   的一方明确失败，不会覆盖已存在的任何产物。目标文件已存在时同样拒绝。
 * - 正式文件先写成临时文件并落盘，签名先改名到位，清单最后到位。两次改名不是一次原子提交；进程
 *   被强制终止时可能留下锁或只有签名没有清单，客户端会按缺少清单拒绝，锁需要人工检查后删除。
 * - 成功时向标准输出打印一份 JSON 摘要（含公钥指纹），可用于发布记录。上传更新源时只传
 *   <channel>.json 和 <channel>.json.sig 两个文件。
 */

export class UpdateSignError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UpdateSignError'
  }
}

const USAGE = [
  '用法：node scripts/sign-update-manifest.mjs --key <私钥 PEM 文件> --installer <MolDesign-<版本>-<架构>.exe> --out <输出目录>',
  '      [--channel latest|test] [--version <x.y.z>] [--arch x64|ia32|arm64]',
  '      [--notes <更新说明> | --notes-file <文件>] [--released-at <YYYY-MM-DDTHH:MM:SSZ>]',
].join('\n')

/** 流式读取整个文件，返回大小和 SHA-512 小写十六进制。 */
async function digestFile(file) {
  let stats
  try {
    stats = await stat(file)
  } catch {
    throw new UpdateSignError(`安装包不存在或无法读取：${file}`)
  }
  if (!stats.isFile()) throw new UpdateSignError(`安装包不是普通文件：${file}`)
  // 客户端对 size 超过上限的清单一律拒绝，超限的包签了也没用；在读之前就拒绝。
  if (stats.size > MAX_INSTALLER_BYTES) {
    throw new UpdateSignError(`安装包 ${stats.size} 字节，超过上限 ${MAX_INSTALLER_BYTES} 字节，未签名：${file}`)
  }
  if (stats.size === 0) throw new UpdateSignError(`安装包是空文件：${file}`)
  const hash = createHash('sha512')
  let size = 0
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
    size += chunk.length
  }
  if (size !== stats.size) throw new UpdateSignError(`读取期间安装包大小发生变化，未签名：${file}`)
  return { size, sha512: hash.digest('hex') }
}

/**
 * 对安装包签名，返回清单原始字节和签名；不写任何文件。
 *
 * @param {{ privateKey: import('node:crypto').KeyObject, installer: string, channel?: string, version?: string,
 *           arch?: string, releaseNotes?: string, releasedAt?: string }} options
 */
export async function signUpdateManifest(options) {
  const { privateKey, installer } = options
  if (!privateKey || privateKey.asymmetricKeyType !== 'ed25519') throw new UpdateSignError('私钥不是 Ed25519 私钥')
  const channel = options.channel ?? 'latest'
  if (!UPDATE_CHANNELS.includes(channel)) throw new UpdateSignError(`不支持的更新通道：${String(channel)}`)

  const fileName = path.basename(installer)
  const parsed = parseInstallerFileName(fileName)
  if (!parsed) throw new UpdateSignError(`安装包文件名不符合约定 MolDesign-<版本>-<架构>.exe：${fileName}`)
  const version = options.version ?? parsed.version
  const arch = options.arch ?? parsed.arch
  if (version !== parsed.version) throw new UpdateSignError(`版本号 ${version} 与安装包文件名里的 ${parsed.version} 不一致`)
  if (arch !== parsed.arch) throw new UpdateSignError(`架构 ${arch} 与安装包文件名里的 ${parsed.arch} 不一致`)

  let releaseNotes
  if (options.releaseNotes !== undefined) {
    releaseNotes = normalizeReleaseNotes(options.releaseNotes)
    if (releaseNotes.length === 0) releaseNotes = undefined
    else if (!isReleaseNotesAcceptable(releaseNotes)) throw new UpdateSignError('更新说明超过长度上限或含控制字符')
  }
  let releasedAt = options.releasedAt
  // 默认取当前时间，精确到秒。
  if (releasedAt === undefined) releasedAt = `${new Date().toISOString().slice(0, 19)}Z`
  if (!isReleasedAtAcceptable(releasedAt)) throw new UpdateSignError('发布时间必须是 UTC 的 YYYY-MM-DDTHH:MM:SSZ')

  const { size, sha512 } = await digestFile(installer)
  const manifest = {
    format: UPDATE_MANIFEST_FORMAT,
    product: UPDATE_PRODUCT,
    channel,
    version,
    arch,
    file: { name: fileName, size, sha512 },
    releasedAt,
    ...(releaseNotes === undefined ? {} : { releaseNotes }),
  }
  const manifestBytes = Buffer.from(serializeUpdateManifest(manifest), 'utf8')
  const signature = sign(null, manifestBytes, privateKey)
  const publicKey = createPublicKey(privateKey)
  // 自检：用对应的公钥验一遍刚写出的签名，验证模块收到的是同样的字节。
  if (!verify(null, manifestBytes, publicKey, signature)) throw new UpdateSignError('签名自检失败')
  const publicKeyBase64 = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64')
  return {
    manifest,
    manifestBytes,
    signature,
    signatureText: `${signature.toString('base64')}\n`,
    publicKeyBase64,
    publicKeyFingerprint: ed25519PublicKeyFingerprint(publicKeyBase64),
  }
}

/**
 * 默认的写入实现，直接操作文件系统。单测要在某一步观察或挂起时，以它为底派生，其余步骤仍走真实文件。
 */
export const defaultUpdateManifestWriter = Object.freeze({
  /**
   * 以独占创建取得锁，并写入持有者的信息，方便事后判断锁是不是上次中断留下的。锁文件已存在时返回
   * false，其他错误照常抛出。写入中途失败时锁文件可能已经建出来，不清理：下一次签署会明确提示检查。
   */
  createLock: (target, contents) => writeFile(target, contents, { flag: 'wx' }).then(() => true, (error) => {
    if (error.code === 'EEXIST') return false
    throw error
  }),
  exists: (target) => stat(target).then(() => true, (error) => { if (error.code === 'ENOENT') return false; throw error }),
  /**
   * 独占创建临时文件并落盘。名字已被别人占用时明确失败，不动那个文件；写到一半失败时，文件是本次
   * 独占创建的，由持有句柄的这一方清掉它再报错。
   */
  writeTemporaryFile: async (target, bytes) => {
    let handle
    try {
      handle = await open(target, 'wx')
    } catch (error) {
      if (error.code === 'EEXIST') throw new UpdateSignError(`临时文件名已被占用，未写入：${target}`)
      throw error
    }
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } catch (error) {
      await handle.close().catch(() => undefined)
      await rm(target, { force: true }).catch(() => undefined)
      throw error
    }
    await handle.close()
  },
  rename: (from, to) => rename(from, to),
  remove: (target) => rm(target, { force: true }),
})

/** 写进锁文件的内容：只记哪个进程在什么时候持有，方便判断锁是不是上次中断留下的。不含任何密钥。 */
function lockContents(channel) {
  return [
    'MolDesign 更新清单签署锁。签署结束时由签署工具自动删除，不要上传。',
    `channel: ${channel}`,
    `pid: ${process.pid}`,
    `startedAt: ${new Date().toISOString()}`,
    '看到这个文件说明有签署进程正在运行，或上次签署被强制终止。确认后手动删除。',
    '',
  ].join('\n')
}

/**
 * 把清单和签名写成一组正式文件。顺序固定：
 *
 *   检查通道 → 建输出目录 → 独占创建锁文件 → 检查两个正式文件 →
 *   写两个临时文件并落盘 → 签名改名到位 → 清单改名到位 → 清理临时文件和锁
 *
 * - 独占创建锁文件是文件系统的原子操作：同目录同通道同一时刻只有一个写入者能走到后面。拿不到锁的
 *   一方明确失败，不写入也不覆盖任何产物。
 * - 拿到锁的一方发现任一正式文件已存在时同样拒绝，原文件不动。
 * - 两次改名是两次独立的操作，不是一次原子提交。清单最后出现，所以读的一方要么看到一对完整的文件，
 *   要么只看到签名而没有清单（客户端按缺少清单拒绝），不会出现没有签名的清单。
 * - 任何一步失败都只清理本次独占创建成功、且还没改名离开的临时文件，以及本次改名到位的签名和锁；
 *   原有的正式文件和别人占着同名位置的文件都不动。
 * - 进程被强制终止会留下锁。锁不会被按时间自动删除，下一次签署明确失败并提示检查。
 *
 * @param {string} outputDirectory
 * @param {string} channel
 * @param {Uint8Array} manifestBytes
 * @param {string} signatureText
 * @param {typeof defaultUpdateManifestWriter} [io]
 */
export async function writeUpdateManifestFiles(outputDirectory, channel, manifestBytes, signatureText, io = defaultUpdateManifestWriter) {
  // 通道会拼进文件名，只认白名单，免得通道字符串指定别的路径。
  if (!UPDATE_CHANNELS.includes(channel)) throw new UpdateSignError(`不支持的更新通道：${JSON.stringify(channel)}`)
  await mkdir(outputDirectory, { recursive: true })
  const manifestPath = path.join(outputDirectory, updateManifestFileName(channel))
  const signaturePath = path.join(outputDirectory, updateSignatureFileName(channel))
  const lockPath = path.join(outputDirectory, updateLockFileName(channel))
  const token = `${process.pid}-${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`
  const temporaryManifest = `${manifestPath}.${token}.tmp`
  const temporarySignature = `${signaturePath}.${token}.tmp`
  if (!await io.createLock(lockPath, lockContents(channel))) {
    throw new UpdateSignError(
      `另一个签署进程正在写入，或上次签署中断后留下了锁：${lockPath}。确认没有签署进程在运行后手动删除它再重试；本工具不会自动删除锁。`,
    )
  }
  // 只有独占创建成功、并且还没改名离开的临时文件才归本次清理。创建失败的文件属于占着这个名字的人。
  const owned = new Set()
  let signatureRenamed = false
  let failed = false
  try {
    for (const target of [manifestPath, signaturePath]) {
      if (await io.exists(target)) throw new UpdateSignError(`目标已存在，拒绝覆盖：${target}`)
    }
    await io.writeTemporaryFile(temporaryManifest, manifestBytes)
    owned.add(temporaryManifest)
    await io.writeTemporaryFile(temporarySignature, signatureText)
    owned.add(temporarySignature)
    await io.rename(temporarySignature, signaturePath)
    owned.delete(temporarySignature)
    signatureRenamed = true
    await io.rename(temporaryManifest, manifestPath)
    owned.delete(temporaryManifest)
  } catch (error) {
    failed = true
    // 清单没能到位时撤回自己刚改名到位的签名。撤回失败时保留原始错误：留下的是有签名没清单，客户端同样拒绝。
    if (signatureRenamed) await io.remove(signaturePath).catch(() => undefined)
    throw error
  } finally {
    for (const target of owned) await io.remove(target).catch(() => undefined)
    const released = await io.remove(lockPath).then(() => true, () => false)
    if (!released && !failed) {
      throw new UpdateSignError(
        `正式文件已经写出，但锁文件没能删除：${lockPath}。确认没有签署进程在运行后手动删除它，否则下一次签署会被拒绝。`,
      )
    }
  }
}

async function loadPrivateKey(file) {
  let pem
  try {
    pem = await readFile(file)
  } catch {
    throw new UpdateSignError(`私钥文件无法读取：${file}`)
  }
  let key
  try {
    key = createPrivateKey({ key: pem, format: 'pem' })
  } catch {
    throw new UpdateSignError('私钥文件无法解析为 Ed25519 私钥（需要未加密的 PKCS#8 PEM 文件）')
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new UpdateSignError('私钥文件不是 Ed25519 私钥')
  return key
}

async function staleTemporaryFiles(outputDirectory) {
  try {
    return (await readdir(outputDirectory)).filter((name) => /^(latest|test)\.json(\.sig)?\..+\.tmp$/.test(name))
  } catch {
    return []
  }
}

/** 命令行入口：解析参数、签名、写文件，返回与标准输出相同的摘要。 */
export async function run(argv) {
  let values
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        key: { type: 'string' },
        installer: { type: 'string' },
        out: { type: 'string' },
        channel: { type: 'string', default: 'latest' },
        version: { type: 'string' },
        arch: { type: 'string' },
        notes: { type: 'string' },
        'notes-file': { type: 'string' },
        'released-at': { type: 'string' },
      },
    }).values
  } catch (error) {
    throw new UpdateSignError(`${error.message}\n${USAGE}`)
  }
  for (const name of ['key', 'installer', 'out']) {
    if (!values[name]) throw new UpdateSignError(`缺少 --${name}\n${USAGE}`)
  }
  if (values.notes !== undefined && values['notes-file'] !== undefined) {
    throw new UpdateSignError(`--notes 与 --notes-file 只能给一个\n${USAGE}`)
  }
  if (values.arch !== undefined && !WINDOWS_ARCHITECTURES.includes(values.arch)) {
    throw new UpdateSignError(`不支持的 Windows 架构：${values.arch}`)
  }
  let releaseNotes
  if (values.notes !== undefined) releaseNotes = values.notes
  if (values['notes-file'] !== undefined) {
    try {
      releaseNotes = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(values['notes-file']))
    } catch {
      throw new UpdateSignError(`更新说明文件无法按 UTF-8 读取：${values['notes-file']}`)
    }
  }

  const installer = path.resolve(values.installer)
  const outputDirectory = path.resolve(values.out)
  const privateKey = await loadPrivateKey(path.resolve(values.key))
  // 全部校验和签名都成功之后才开始写文件。
  const signed = await signUpdateManifest({
    privateKey,
    installer,
    channel: values.channel,
    version: values.version,
    arch: values.arch,
    releaseNotes,
    releasedAt: values['released-at'],
  })
  const stale = await staleTemporaryFiles(outputDirectory)
  if (stale.length > 0) process.stderr.write(`提示：输出目录里有未完成的临时文件，发布时不要带上：${stale.join('、')}\n`)
  await writeUpdateManifestFiles(outputDirectory, signed.manifest.channel, signed.manifestBytes, signed.signatureText)
  return {
    product: signed.manifest.product,
    channel: signed.manifest.channel,
    version: signed.manifest.version,
    arch: signed.manifest.arch,
    file: signed.manifest.file,
    publicKeyFingerprint: signed.publicKeyFingerprint,
    manifestPath: path.join(outputDirectory, updateManifestFileName(signed.manifest.channel)),
    signaturePath: path.join(outputDirectory, updateSignatureFileName(signed.manifest.channel)),
  }
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (import.meta.url === entry) {
  try {
    process.stdout.write(`${JSON.stringify(await run(process.argv.slice(2)), null, 2)}\n`)
  } catch (error) {
    process.stderr.write(`${error instanceof UpdateSignError ? error.message : `签署失败：${error && error.message ? error.message : String(error)}`}\n`)
    process.exitCode = 1
  }
}
