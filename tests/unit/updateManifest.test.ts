import { execFile, spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultUpdateManifestWriter, run, signUpdateManifest, UpdateSignError, writeUpdateManifestFiles, type SignedUpdateManifest, type UpdateManifestWriter } from '../../scripts/sign-update-manifest.mjs'
import { MAX_INSTALLER_BYTES, MAX_MANIFEST_BYTES, ed25519PublicKeyFingerprint } from '../../shared/updateManifestFormat.mjs'
import {
  UpdateFileError,
  UpdateManifestError,
  VerifiedUpdate,
  resolveUpdateFileUrl,
  verifyUpdateManifest,
  type UpdateExpectation,
  type UpdateManifestInput,
} from '../../shells/electron/main/updates/updateManifest'

// 签署工具经 node:fs 的 createReadStream 读安装包、经 node:fs/promises 的 stat 取大小。这两个函数换成
// 可观察的替身（默认仍调用原函数），用来确认超限样本在读取之前就被拒绝；其余函数保持原样。
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, createReadStream: vi.fn(actual.createReadStream) }
})
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, stat: vi.fn(actual.stat) }
})

/**
 * B7-01C：临时测试密钥 → 签署临时样本 → 校验原始字节和文件的真实往返，以及每一类拒绝。
 * 密钥只在内存里生成；样本和私钥 PEM 只写进系统临时目录，每个用例结束后删除。
 */

const execFileAsync = promisify(execFile)
const signer = path.resolve('scripts/sign-update-manifest.mjs')
const NEW_VERSION = '1.10.3'
const CURRENT_VERSION = '1.10.2'
const SAMPLE_SIZE = 200_001

interface TestKey {
  privateKey: KeyObject
  publicKeyBase64: string
  fingerprint: string
}

let directory: string
let appKey: TestKey
let otherKey: TestKey

function makeKey(): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const publicKeyBase64 = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64')
  return { privateKey, publicKeyBase64, fingerprint: ed25519PublicKeyFingerprint(publicKeyBase64) }
}

/** 造一个指定大小的安装包样本；返回内容，便于之后造同大小异内容的副本。 */
function writeInstaller(name: string, size = SAMPLE_SIZE): { file: string; bytes: Buffer } {
  const bytes = Buffer.alloc(size)
  for (let index = 0; index < size; index += 1) bytes[index] = (index * 31 + 7) % 251
  const file = path.join(directory, name)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, bytes)
  return { file, bytes }
}

/** 与另一个样本大小相同、只有中间一个字节不同。 */
function writeTwin(sample: { bytes: Buffer }, name: string): { file: string; bytes: Buffer } {
  const bytes = Buffer.from(sample.bytes)
  bytes[100_000] ^= 0xFF
  const file = path.join(directory, name)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, bytes)
  return { file, bytes }
}

const installerName = (version = NEW_VERSION, arch = 'x64') => `MolDesign-${version}-${arch}.exe`

async function signedSample(version = NEW_VERSION, arch = 'x64', key = appKey) {
  const sample = writeInstaller(installerName(version, arch))
  const signed = await signUpdateManifest({ privateKey: key.privateKey, installer: sample.file })
  return { ...sample, signed }
}

const expectation = (overrides: Partial<UpdateExpectation> = {}): UpdateExpectation => ({
  publicKey: appKey.publicKeyBase64,
  product: 'MolDesign',
  channel: 'latest',
  arch: 'x64',
  currentVersion: CURRENT_VERSION,
  ...overrides,
})

/** 验证模块的输入是更新源上两个文件的原始字节：清单和签名文件（base64 文本）。 */
const inputOf = (signed: SignedUpdateManifest, signature: Uint8Array = Buffer.from(signed.signatureText), manifest: Uint8Array = signed.manifestBytes): UpdateManifestInput => (
  { manifest, signature }
)
const signedText = (signed: SignedUpdateManifest): string => signed.manifestBytes.toString('utf8')

/** 返回拒绝理由；清单没有被拒绝时让用例失败。 */
function rejectsWith(input: UpdateManifestInput, overrides: Partial<UpdateExpectation> = {}, label = ''): string {
  try {
    verifyUpdateManifest(input, expectation(overrides))
  } catch (error) {
    if (error instanceof UpdateManifestError) return error.reason
    throw error
  }
  throw new Error(`清单没有被拒绝：${label}`)
}

/** 返回文件被拒绝的理由；文件通过复验时让用例失败。 */
async function fileRejectsWith(update: VerifiedUpdate, file: string): Promise<string> {
  try {
    await update.verifyFile(file)
  } catch (error) {
    if (error instanceof UpdateFileError) return error.reason
    throw error
  }
  throw new Error(`安装包没有被拒绝：${file}`)
}

/** 任意清单字节，用给定私钥对原始字节签名并写成签名文件的形式；用来造「签名有效但内容不该接受」的样本。 */
function craft(content: string | Buffer, key: TestKey = appKey): UpdateManifestInput {
  const manifest = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
  return { manifest, signature: Buffer.from(`${sign(null, manifest, key.privateKey).toString('base64')}\n`) }
}

/** 改写清单并保持签署工具的书写形式，供 craft 签名；字段值故意松散，以便造出不合法的样本。 */
type LooseManifest = Record<string, unknown>
const fileOf = (record: LooseManifest): Record<string, unknown> => record.file as Record<string, unknown>
function editManifest(text: string, edit: (record: LooseManifest) => void): string {
  const record = JSON.parse(text) as LooseManifest
  edit(record)
  return `${JSON.stringify(record, null, 2)}\n`
}

function writeKeyFile(name: string, key: TestKey): string {
  const file = path.join(directory, name)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, key.privateKey.export({ type: 'pkcs8', format: 'pem' }))
  return file
}

const listFiles = (target: string): string[] => (existsSync(target) ? readdirSync(target).sort() : [])

interface SignerResult {
  code: number
  stdout: string
  stderr: string
}

async function runSigner(args: string[]): Promise<SignerResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [signer, ...args], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
    return { code: 0, stdout, stderr }
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    return { code: typeof failure.code === 'number' ? failure.code : 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' }
  }
}

/**
 * 本文件做真实的密码运算和文件读写，并启动 Node 子进程。整套单测并跑时这些操作会慢一个数量级以上，
 * 默认的 5 秒不够，三个用例组统一放宽时限。
 *
 * 只有标准输出、标准错误和退出码的契约，以及跨进程的互斥需要真实子进程；其余命令行行为直接调用
 * 导出的 run()。
 */
const TEST_TIMEOUT = 30_000
/** 用例里每一次可控等待的上限：到时间还没等到就失败，不会挂死，也不靠重试。 */
const WAIT_TIMEOUT = 20_000

/** run() 失败时返回错误；成功则让用例失败。 */
async function runFailure(args: string[]): Promise<Error> {
  const failure = await run(args).catch((error: unknown) => error)
  expect(failure, args.join(' ')).toBeInstanceOf(UpdateSignError)
  return failure as Error
}

/** 可控等待：由 open() 放行。 */
function latch(): { promise: Promise<void>; open: () => void } {
  let open!: () => void
  const promise = new Promise<void>((resolve) => { open = resolve })
  return { promise, open }
}

/** 给等待加上限。 */
async function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = WAIT_TIMEOUT): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`等待超时：${label}`)), timeoutMs)
  })
  try {
    return await Promise.race([promise, guard])
  } finally {
    clearTimeout(timer)
  }
}

interface WriterGates {
  /** 拿到锁、通过存在性检查之后，写第一个临时文件之前。 */
  beforeFirstWrite?: () => Promise<void>
  /** 把签名改名到位之前。 */
  beforeSignatureRename?: () => Promise<void>
  /** 把签名改名到位之后，把清单改名到位之前。 */
  afterSignatureRename?: () => Promise<void>
}

/** 以模块的默认写入实现为底，只在指定位置挂起，用来固定两个写入者的交错顺序。 */
function gatedWriter(gates: WriterGates): UpdateManifestWriter {
  const real = defaultUpdateManifestWriter
  let writes = 0
  let renames = 0
  return {
    ...real,
    writeTemporaryFile: async (target, bytes) => {
      const first = writes === 0
      writes += 1
      if (first) await gates.beforeFirstWrite?.()
      await real.writeTemporaryFile(target, bytes)
    },
    rename: async (from, to) => {
      renames += 1
      if (renames === 1) await gates.beforeSignatureRename?.()
      await real.rename(from, to)
      if (renames === 1) await gates.afterSignatureRename?.()
    },
  }
}

/** 子进程脚本：用模块默认的写入实现写一对产物，写完第一个临时文件后停下，等父进程放行。 */
const HOLDING_WRITER = [
  'const [moduleUrl, out, manifestFile, signatureFile] = process.argv.slice(1)',
  "const { readFileSync } = await import('node:fs')",
  'const { writeUpdateManifestFiles, defaultUpdateManifestWriter } = await import(moduleUrl)',
  'let writes = 0',
  'const io = {',
  '  ...defaultUpdateManifestWriter,',
  '  writeTemporaryFile: async (target, bytes) => {',
  '    await defaultUpdateManifestWriter.writeTemporaryFile(target, bytes)',
  '    writes += 1',
  '    if (writes === 1) {',
  "      process.stdout.write('LOCKED\\n')",
  "      await new Promise((resolve) => process.stdin.once('data', resolve))",
  '    }',
  '  },',
  '}',
  'try {',
  "  await writeUpdateManifestFiles(out, 'latest', readFileSync(manifestFile), readFileSync(signatureFile), io)",
  '} catch (error) {',
  "  process.stderr.write(`签署失败：${error && error.message ? error.message : String(error)}`)",
  '  process.exitCode = 1',
  '}',
].join('\n')

interface ChildExit {
  code: number | null
  stderr: string
}

interface HoldingWriter {
  /** 子进程已拿到锁、通过存在性检查并写完第一个临时文件，正在等待放行。 */
  locked: Promise<void>
  /** 子进程结束。 */
  exited: Promise<ChildExit>
  /** 放行，让子进程把一对产物写完并退出。 */
  release: () => Promise<ChildExit>
  /** 强制终止子进程，模拟签署进程被杀掉。 */
  kill: () => void
}

/** 另起一个 Node 进程写入：它拿到锁后会停下并保持持有，直到父进程放行或终止它。 */
function spawnHoldingWriter(out: string, signed: SignedUpdateManifest): HoldingWriter {
  const manifestFile = path.join(directory, 'holder-manifest.bin')
  const signatureFile = path.join(directory, 'holder-signature.bin')
  writeFileSync(manifestFile, signed.manifestBytes)
  writeFileSync(signatureFile, signed.signatureText)
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', HOLDING_WRITER, '--', pathToFileURL(signer).href, out, manifestFile, signatureFile],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  let stdout = ''
  let stderr = ''
  let announce!: () => void
  let abandon!: (error: Error) => void
  const locked = new Promise<void>((resolve, reject) => { announce = resolve; abandon = reject })
  // 用例先失败时没人等这个承诺，它之后的拒绝不应被当成未处理的异常。
  locked.catch(() => undefined)
  const exited = new Promise<ChildExit>((resolve) => {
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.includes('LOCKED')) announce()
    })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('close', (code) => {
      abandon(new Error(`子进程还没持有锁就退出了（退出码 ${code}）：${stderr}`))
      resolve({ code, stderr })
    })
  })
  return {
    locked: withTimeout(locked, '子进程持有锁'),
    exited: withTimeout(exited, '子进程结束'),
    release: () => {
      // 写完就关闭管道：子进程读过标准输入后，管道不关它就不会结束。
      child.stdin.end('go\n')
      return withTimeout(exited, '子进程结束')
    },
    kill: () => { if (child.exitCode === null) child.kill() },
  }
}

/** 与脚本默认实现等价的写入操作，供替身复用。 */
function writerForTest(): UpdateManifestWriter {
  return {
    exists: (target) => Promise.resolve(existsSync(target)),
    createLock: (target, contents) => {
      try {
        writeFileSync(target, contents, { flag: 'wx' })
        return Promise.resolve(true)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return Promise.resolve(false)
        return Promise.reject(error)
      }
    },
    writeTemporaryFile: (target, bytes) => {
      try {
        writeFileSync(target, bytes, { flag: 'wx' })
        return Promise.resolve()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return Promise.reject(new UpdateSignError(`临时文件名已被占用，未写入：${target}`))
        return Promise.reject(error)
      }
    },
    rename: (from, to) => { renameSync(from, to); return Promise.resolve() },
    remove: (target) => { rmSync(target, { force: true }); return Promise.resolve() },
  }
}

beforeEach(() => {
  directory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'moldesign-update-manifest-')))
  appKey = makeKey()
  otherKey = makeKey()
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
  vi.mocked(createReadStream).mockReset()
  vi.mocked(stat).mockReset()
})

describe('Windows 更新清单验证（B7-01C）', { timeout: TEST_TIMEOUT }, () => {
  it('临时密钥签署的样本通过原始字节验证，字段与安装包一致', async () => {
    const { file, signed } = await signedSample()
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    expect(update).toBeInstanceOf(VerifiedUpdate)
    expect(update).toMatchObject({
      version: NEW_VERSION, product: 'MolDesign', channel: 'latest', arch: 'x64', isNewer: true, keyFingerprint: appKey.fingerprint,
    })
    expect(update.fileName).toBe(installerName())
    expect(update.fileSize).toBe(SAMPLE_SIZE)
    expect(update.fileSha512).toBe(createHash('sha512').update(readFileSync(file)).digest('hex'))
    expect(update.releaseNotes).toBeUndefined()
    expect(Object.isFrozen(update.manifest)).toBe(true)
    expect(Object.isFrozen(update.manifest.file)).toBe(true)
  })

  it('下载后与安装前各复验一次文件都通过，返回实际文件的大小和摘要', async () => {
    const { file, signed } = await signedSample()
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    const afterDownload = await update.verifyFile(file)
    const beforeInstall = await update.verifyFile(file)
    expect(afterDownload).toMatchObject({ path: file, size: SAMPLE_SIZE, sha512: update.fileSha512 })
    expect(beforeInstall).toMatchObject({ path: file, size: SAMPLE_SIZE, sha512: update.fileSha512 })
    expect(afterDownload.verifiedAt).toBeLessThanOrEqual(beforeInstall.verifiedAt)
    expect(Object.isFrozen(afterDownload)).toBe(true)
  })

  it('签名单独文件有无末尾换行都接受；带 BOM、多出一行、少一位或换回清单字节都被拒绝', async () => {
    const { signed } = await signedSample()
    const base64 = signed.signature.toString('base64')
    for (const signature of [`${base64}\n`, base64, `${base64}\r\n`]) {
      expect(verifyUpdateManifest(inputOf(signed, Buffer.from(signature)), expectation()).version).toBe(NEW_VERSION)
    }
    expect(rejectsWith(inputOf(signed, Buffer.from(`\uFEFF${base64}\n`)))).toBe('invalid-signature')
    expect(rejectsWith(inputOf(signed, Buffer.from(`${base64}\n${base64}\n`)))).toBe('invalid-signature')
    expect(rejectsWith(inputOf(signed, Buffer.from(`${base64.slice(0, 86)}=\n`)))).toBe('invalid-signature')
    expect(rejectsWith(inputOf(signed, signed.manifestBytes))).toBe('invalid-signature')
  })

  it('base64 写法不规范的签名被拒绝，哪怕解码后是同一个签名', async () => {
    const { signed } = await signedSample()
    const base64 = signed.signature.toString('base64')
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const last = alphabet.indexOf(base64[85])
    // 末尾填充位上多出的比特不改变解码结果，但不是签署工具的写法。
    const variant = alphabet[(last & ~3) | ((last + 1) & 3)]
    const nonCanonical = `${base64.slice(0, 85)}${variant}${base64.slice(86)}`
    expect(Buffer.from(nonCanonical, 'base64').equals(signed.signature)).toBe(true)
    expect(rejectsWith(inputOf(signed, Buffer.from(`${nonCanonical}\n`)))).toBe('invalid-signature')
  })

  it('test 通道的清单只交给 test 通道的客户端', async () => {
    const sample = await signedSample()
    const testChannel = await signUpdateManifest({ privateKey: appKey.privateKey, installer: sample.file, channel: 'test' })
    expect(testChannel.manifest.channel).toBe('test')
    expect(verifyUpdateManifest(inputOf(testChannel), expectation({ channel: 'test' })).channel).toBe('test')
    expect(rejectsWith(inputOf(testChannel))).toBe('channel-mismatch')
    expect(rejectsWith(inputOf(sample.signed), { channel: 'test' })).toBe('channel-mismatch')
  })

  it('更新说明与发布时间随清单一起签名，缺省时为 undefined', async () => {
    const sample = await signedSample()
    const plain = verifyUpdateManifest(inputOf(sample.signed), expectation())
    expect(plain.releaseNotes).toBeUndefined()
    expect(plain.manifest.releasedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    const signed = await signUpdateManifest({
      privateKey: appKey.privateKey, installer: sample.file, releaseNotes: '第一行\n第二行', releasedAt: '2026-12-05T06:00:00Z',
    })
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    expect(update.releaseNotes).toBe('第一行\n第二行')
    expect(update.manifest.releasedAt).toBe('2026-12-05T06:00:00Z')
  })

  it('同版与旧版清单验签通过但 isNewer 为 false，只有更高的有效版本才为 true', async () => {
    const cases: Array<[string, string, boolean]> = [
      [CURRENT_VERSION, CURRENT_VERSION, false],
      ['1.10.1', CURRENT_VERSION, false],
      ['1.9.9', CURRENT_VERSION, false],
      [NEW_VERSION, CURRENT_VERSION, true],
      ['1.10.10', '1.10.9', true],
      ['1.10.9', '1.10.10', false],
      ['2.0.0', '1.99.99', true],
    ]
    for (const [version, currentVersion, newer] of cases) {
      const { signed } = await signedSample(version)
      const update = verifyUpdateManifest(inputOf(signed), expectation({ currentVersion }))
      expect(update.isNewer, `${version} 对 ${currentVersion}`).toBe(newer)
      expect(update.newerThan(currentVersion)).toBe(newer)
    }
  })

  it('无签名被拒绝：签名缺失、空文件、只有空白', async () => {
    const { signed } = await signedSample()
    expect(rejectsWith({ manifest: signed.manifestBytes })).toBe('signature-missing')
    expect(rejectsWith({ manifest: signed.manifestBytes, signature: new Uint8Array(0) })).toBe('signature-missing')
    expect(rejectsWith({ manifest: signed.manifestBytes, signature: null })).toBe('signature-missing')
    expect(rejectsWith(inputOf(signed, Buffer.from('  \n')))).toBe('invalid-signature')
    expect(rejectsWith(inputOf(signed, Buffer.from('\n')))).toBe('invalid-signature')
  })

  it('另一把私钥签的清单被拒绝，预置公钥才是信任根', async () => {
    const forged = await signedSample(NEW_VERSION, 'x64', otherKey)
    expect(rejectsWith(inputOf(forged.signed))).toBe('invalid-signature')
    const genuine = await signedSample()
    expect(rejectsWith(inputOf(genuine.signed), { publicKey: otherKey.publicKeyBase64 })).toBe('invalid-signature')
  })

  it('清单改一个字节被拒绝；签名改一个字节也被拒绝', async () => {
    const { signed } = await signedSample()
    const manifest = Buffer.from(signed.manifestBytes)
    manifest[40] = manifest[40] === 0x20 ? 0x09 : 0x20
    // 签名不变、清单变了一个字节：签名对不上新字节。
    expect(rejectsWith(inputOf(signed, Buffer.from(signed.signatureText), manifest))).toBe('invalid-signature')
    // 签名文件里换掉一个字母：清单不变，签名对不上。
    const changed = signed.signatureText.replace(/^([A-Za-z0-9+/]{10})([A-Za-z0-9+/])/, (_, head: string, char: string) => `${head}${char === 'A' ? 'B' : 'A'}`)
    expect(changed).not.toBe(signed.signatureText)
    expect(rejectsWith(inputOf(signed, Buffer.from(changed)))).toBe('invalid-signature')
    expect(verifyUpdateManifest(inputOf(signed), expectation()).version).toBe(NEW_VERSION)
  })

  it('安装包被替换并改了清单里的摘要和大小：不重签或换钥重签都被拒；正确私钥重签后原包不再匹配', async () => {
    const original = await signedSample()
    const twin = writeTwin(original, 'twin/MolDesign-1.10.3-x64.exe')
    const pointsToTwin = editManifest(signedText(original.signed), (record) => {
      record.file = { name: installerName(), size: SAMPLE_SIZE, sha512: createHash('sha512').update(twin.bytes).digest('hex') }
    })
    // 只改清单、沿用原签名：签名对不上新字节。
    expect(rejectsWith({ manifest: Buffer.from(pointsToTwin), signature: Buffer.from(original.signed.signatureText) })).toBe('invalid-signature')
    // 改了清单并用另一把私钥重签。
    expect(rejectsWith(craft(pointsToTwin, otherKey))).toBe('invalid-signature')
    // 发布端自己的私钥重签：清单有效，但它描述的是替换后的文件，原包不再匹配。
    const resigned = verifyUpdateManifest(craft(pointsToTwin), expectation())
    expect(await fileRejectsWith(resigned, original.file)).toBe('digest-mismatch')
    await expect(resigned.verifyFile(twin.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
  })

  it('大小相同但内容不同的安装包被拒绝（摘要不符）', async () => {
    const genuine = writeInstaller(installerName())
    const twin = writeTwin(genuine, 'twin/MolDesign-1.10.3-x64.exe')
    expect(twin.bytes.length).toBe(genuine.bytes.length)
    expect(twin.bytes.equals(genuine.bytes)).toBe(false)
    const signed = await signUpdateManifest({ privateKey: appKey.privateKey, installer: genuine.file })
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    await expect(update.verifyFile(genuine.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
    expect(await fileRejectsWith(update, twin.file)).toBe('digest-mismatch')
  })

  it('验证通过后安装包被换掉、截断、加长或删除，复验失败', async () => {
    const { file, bytes, signed } = await signedSample()
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    await expect(update.verifyFile(file)).resolves.toMatchObject({ size: SAMPLE_SIZE })

    const swapped = Buffer.from(bytes)
    swapped[SAMPLE_SIZE - 1] ^= 0xFF
    writeFileSync(file, swapped)
    expect(await fileRejectsWith(update, file)).toBe('digest-mismatch')

    writeFileSync(file, bytes.subarray(0, SAMPLE_SIZE - 1))
    expect(await fileRejectsWith(update, file)).toBe('size-mismatch')

    writeFileSync(file, Buffer.concat([bytes, Buffer.from([0])]))
    expect(await fileRejectsWith(update, file)).toBe('size-mismatch')

    rmSync(file)
    expect(await fileRejectsWith(update, file)).toBe('not-found')

    const folder = path.join(directory, 'folder.exe')
    mkdirSync(folder)
    expect(await fileRejectsWith(update, folder)).toBe('not-a-file')
  })

  it('清单带地址、备用文件、公钥等未知字段时被拒绝，即使是正确私钥签的', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    const extra: Array<[string, unknown]> = [
      ['url', 'https://evil.example/MolDesign-1.10.3-x64.exe'],
      ['baseUrl', 'https://evil.example/'],
      ['provider', 'generic'],
      ['files', [{ url: 'https://evil.example/a.exe', sha512: '0'.repeat(128) }]],
      ['packages', { x64: { file: 'a.exe' } }],
      ['publicKey', otherKey.publicKeyBase64],
      ['publisherName', 'CN=Evil'],
      ['sha512', 'f'.repeat(128)],
      ['minimumSystemVersion', '10.0'],
      ['stagingPercentage', 100],
    ]
    for (const [key, value] of extra) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record[key] = value })), undefined, key)).toBe('unknown-field')
    }
    // 伪造公钥：清单里带上攻击者自己的公钥。
    const forged = editManifest(text, (record) => { record.publicKey = otherKey.publicKeyBase64 })
    expect(rejectsWith(craft(forged, otherKey))).toBe('invalid-signature')
    expect(rejectsWith(craft(forged))).toBe('unknown-field')
    // file 里也不得多出字段。
    expect(rejectsWith(craft(editManifest(text, (record) => { record.file = { ...fileOf(record), url: 'https://evil.example/a.exe' } })))).toBe('unknown-field')
  })

  it('缺少任一必填字段被拒绝', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    for (const key of ['format', 'product', 'channel', 'version', 'arch', 'file']) {
      expect(rejectsWith(craft(editManifest(text, (record) => { delete record[key] })), undefined, key)).toBe('missing-field')
    }
    for (const key of ['name', 'size', 'sha512']) {
      const without = editManifest(text, (record) => {
        record.file = Object.fromEntries(Object.entries(fileOf(record)).filter(([name]) => name !== key))
      })
      expect(rejectsWith(craft(without), undefined, `file.${key}`)).toBe('missing-field')
    }
  })

  it('文件名不能带目录、路径穿越或绝对地址', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    for (const name of [
      `../${installerName()}`,
      `..\\${installerName()}`,
      `sub/${installerName()}`,
      `\\server\\share\\${installerName()}`,
      `https://evil.example/${installerName()}`,
      `//evil.example/${installerName()}`,
      `${installerName()} `,
      'MolDesign-1.10.4-x64.exe',
      'MolDesign-1.10.3-arm64.exe',
      'MolDesign-1.10.3-x64.exe.',
    ]) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record.file = { ...fileOf(record), name } })), undefined, name)).toBe('file-name-mismatch')
    }
  })

  it('大小或摘要不合法被拒绝', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    for (const size of [0, -1, 1.5, String(SAMPLE_SIZE), 2 ** 33, null, Number.MAX_SAFE_INTEGER]) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record.file = { ...fileOf(record), size } })), undefined, `size ${String(size)}`)).toBe('invalid-field')
    }
    const digest = signed.manifest.file.sha512
    for (const sha512 of [digest.toUpperCase(), digest.slice(1), `${digest.slice(0, 63)}g${digest.slice(64)}`, 'a'.repeat(64), '']) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record.file = { ...fileOf(record), sha512 } })), undefined, `sha512 ${sha512.slice(0, 8)}`)).toBe('invalid-field')
    }
  })

  it('非目标产品、通道或架构，以及版本与文件名不一致时被拒绝', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    expect(rejectsWith(craft(editManifest(text, (record) => { record.product = 'OtherDesign' })))).toBe('product-mismatch')
    expect(rejectsWith(craft(editManifest(text, (record) => { record.channel = 'test' })))).toBe('channel-mismatch')
    expect(rejectsWith(craft(editManifest(text, (record) => { record.arch = 'arm64' })))).toBe('arch-mismatch')
    expect(rejectsWith(craft(editManifest(text, (record) => { record.arch = 'ppc' })))).toBe('arch-mismatch')
    expect(rejectsWith(inputOf(signed), { arch: 'arm64' })).toBe('arch-mismatch')
    expect(rejectsWith(inputOf(signed), { product: 'OtherDesign' })).toBe('product-mismatch')
    expect(rejectsWith(craft(editManifest(text, (record) => { record.version = '1.10.4' })))).toBe('file-name-mismatch')
    for (const version of ['1.10', '1.10.3-beta', '01.10.3', '1.10.03', 'v1.10.3', '1.10.3+build', '65536.0.0']) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record.version = version })), undefined, version)).toBe('invalid-field')
    }
    expect(rejectsWith(craft(editManifest(text, (record) => { record.format = 2 })))).toBe('unsupported-format')
    expect(rejectsWith(craft(editManifest(text, (record) => { record.format = '1' })))).toBe('unsupported-format')
  })

  it('清单的书写形式与签署工具不一致时被拒绝，即使是正确私钥签的', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    const reversed = ((): string => {
      const record = JSON.parse(text) as Record<string, unknown>
      return `${JSON.stringify(Object.fromEntries(Object.entries(record).reverse()), null, 2)}\n`
    })()
    const variants: Record<string, string> = {
      四空格缩进: `${JSON.stringify(JSON.parse(text), null, 4)}\n`,
      没有末尾换行: text.trimEnd(),
      字段顺序不同: reversed,
      多一个空行: text.replace('\n', '\n\n'),
      重复的键: text.replace(`"version": "${NEW_VERSION}"`, `"version": "9.9.9",\n  "version": "${NEW_VERSION}"`),
      转义写法: text.replace('"MolDesign"', '"Mol\\u0044esign"'),
      科学计数法: text.replace(`"size": ${SAMPLE_SIZE}`, `"size": 2.00001e5`),
    }
    for (const [label, variant] of Object.entries(variants)) {
      expect(variant).not.toBe(text)
      expect(rejectsWith(craft(variant), undefined, label)).toBe('non-canonical')
    }
  })

  it('不是 UTF-8、不是 JSON、过大或空的清单被拒绝', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    expect(rejectsWith(craft(Buffer.concat([Buffer.from([0xFF, 0xFE, 0x61]), Buffer.from(text)])))).toBe('invalid-encoding')
    expect(rejectsWith(craft(Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(text)])))).toBe('invalid-json')
    expect(rejectsWith(craft(`${text}x`))).toBe('invalid-json')
    expect(rejectsWith(craft(`[${text.trimEnd()}]`))).toBe('invalid-json')
    expect(rejectsWith(craft('null'))).toBe('invalid-json')
    const oversized = editManifest(text, (record) => { record.releaseNotes = 'x'.repeat(MAX_MANIFEST_BYTES) })
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(MAX_MANIFEST_BYTES)
    expect(rejectsWith(craft(oversized))).toBe('manifest-too-large')
    const signature = Buffer.from(signed.signatureText)
    expect(rejectsWith({ manifest: new Uint8Array(0), signature })).toBe('manifest-missing')
    expect(rejectsWith({ manifest: 'not bytes' as unknown as Uint8Array, signature })).toBe('manifest-missing')
    // __proto__ 在 JSON 解析后是自有属性，同样算多出的字段。
    expect(rejectsWith(craft(text.replace('"format"', '"__proto__": {"polluted": true},\n  "format"')))).toBe('unknown-field')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('更新说明或发布时间不合法被拒绝', async () => {
    const { signed } = await signedSample()
    const text = signedText(signed)
    for (const releaseNotes of ['x'.repeat(2049), ' 前导空白', '尾部空白 ', '带回车\r', '含\0空字符', 12]) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record.releaseNotes = releaseNotes })), undefined, String(releaseNotes).slice(0, 6))).toBe('invalid-field')
    }
    for (const releasedAt of ['2026-02-30T00:00:00Z', '2026-12-05T06:00:00+00:00', '2026-12-05T06:00:00.000Z', '昨天', '2026-12-05', 20261205]) {
      expect(rejectsWith(craft(editManifest(text, (record) => { record.releasedAt = releasedAt })), undefined, String(releasedAt))).toBe('invalid-field')
    }
  })

  it('预期值不合法时抛 TypeError，不当成更新失败', async () => {
    const { signed } = await signedSample()
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const keyText = appKey.publicKeyBase64
    const last = alphabet.indexOf(keyText[42])
    const nonCanonicalKey = `${keyText.slice(0, 42)}${alphabet[(last & ~3) | ((last + 1) & 3)]}${keyText.slice(43)}`
    const invalid: Array<Partial<UpdateExpectation>> = [
      { publicKey: 'not-base64' },
      { publicKey: Buffer.alloc(31).toString('base64') },
      { publicKey: nonCanonicalKey },
      { publicKey: '' },
      { product: '' },
      { channel: 'beta' as unknown as 'latest' },
      { arch: 'ppc' as unknown as 'x64' },
      { currentVersion: '1.10' },
      { currentVersion: '1.10.3-beta' },
    ]
    for (const overrides of invalid) {
      expect(() => verifyUpdateManifest(inputOf(signed), expectation(overrides)), JSON.stringify(overrides)).toThrow(TypeError)
    }
  })

  it('实例只能由 verify 创建，清单内容与复验结果不可改', async () => {
    const { file, signed } = await signedSample()
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    const forged = { format: 1, product: 'MolDesign', channel: 'latest', version: '9.9.9', arch: 'x64', file: { name: 'MolDesign-9.9.9-x64.exe', size: 1, sha512: '0'.repeat(128) } }
    expect(() => Reflect.construct(VerifiedUpdate, [forged, 'SHA256:x', CURRENT_VERSION])).toThrow(TypeError)
    expect(() => Reflect.construct(VerifiedUpdate, [])).toThrow(TypeError)
    const manifest = update.manifest as unknown as Record<string, unknown>
    expect(() => { manifest.version = '9.9.9' }).toThrow(TypeError)
    expect(() => { (manifest.file as Record<string, unknown>).sha512 = '0'.repeat(128) }).toThrow(TypeError)
    const verified = await update.verifyFile(file) as unknown as Record<string, unknown>
    expect(() => { verified.size = 1 }).toThrow(TypeError)
  })

  it('下载地址只能由受控源基址和已验签的文件名组成', async () => {
    const { signed } = await signedSample()
    const update = verifyUpdateManifest(inputOf(signed), expectation())
    expect(resolveUpdateFileUrl('https://updates.example.com/moldesign/', update).href).toBe(`https://updates.example.com/moldesign/${installerName()}`)
    expect(resolveUpdateFileUrl(new URL('https://updates.example.com/a/b/'), update).pathname).toBe(`/a/b/${installerName()}`)
    for (const base of ['http://updates.example.com/moldesign/', 'https://user:pw@updates.example.com/moldesign/', 'https://updates.example.com/moldesign/?x=1', 'https://updates.example.com/moldesign/#f', 'https://updates.example.com/moldesign']) {
      expect(() => resolveUpdateFileUrl(base, update), base).toThrow(TypeError)
    }
    expect(() => resolveUpdateFileUrl('https://updates.example.com/moldesign/', { fileName: 'evil.exe' } as unknown as VerifiedUpdate)).toThrow(TypeError)
  })
})

describe('发布端签署工具（B7-01C）', { timeout: TEST_TIMEOUT }, () => {
  it('命令行对最终安装包流式计算大小和 SHA-512，写出清单与签名，输出里没有私钥', async () => {
    const size = 3 * 1024 * 1024 + 7
    const sample = writeInstaller(installerName(), size)
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const out = path.join(directory, 'out')
    const result = await runSigner(['--key', keyFile, '--installer', sample.file, '--out', out])
    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toMatchObject({
      product: 'MolDesign', channel: 'latest', version: NEW_VERSION, arch: 'x64',
      file: { name: installerName(), size, sha512: createHash('sha512').update(sample.bytes).digest('hex') },
      publicKeyFingerprint: appKey.fingerprint,
      manifestPath: path.join(out, 'latest.json'),
      signaturePath: path.join(out, 'latest.json.sig'),
    })
    expect(result.stdout).not.toContain('PRIVATE KEY')
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])
    const update = verifyUpdateManifest(
      { manifest: readFileSync(path.join(out, 'latest.json')), signature: readFileSync(path.join(out, 'latest.json.sig')) },
      { publicKey: appKey.publicKeyBase64, product: 'MolDesign', channel: 'latest', arch: 'x64', currentVersion: CURRENT_VERSION },
    )
    expect(update.isNewer).toBe(true)
    await expect(update.verifyFile(sample.file)).resolves.toMatchObject({ size })
  })

  it('命令行失败时退出码为 1，错误只进标准错误，不回显私钥文件内容，也不留下输出', async () => {
    const sample = writeInstaller(installerName())
    const pem = appKey.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    const body = pem.split('\n').find((line) => line.length > 40) ?? 'PRIVATE KEY'
    const garbage = path.join(directory, 'garbage.pem')
    writeFileSync(garbage, 'not a key at all, but a secret looking line: ALLENBY')
    const out = path.join(directory, 'out')
    const result = await runSigner(['--key', garbage, '--installer', sample.file, '--out', out])
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('私钥文件无法解析')
    for (const secret of [body, 'BEGIN', 'ALLENBY', 'MII']) expect(result.stderr).not.toContain(secret)
    expect(listFiles(out)).toEqual([])
  })

  it('目标文件已存在、或只剩上一次的签名时拒绝覆盖，原文件不变', async () => {
    const sample = writeInstaller(installerName())
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const out = path.join(directory, 'out')
    const args = ['--key', keyFile, '--installer', sample.file, '--out', out]
    expect(await run(args)).toMatchObject({ manifestPath: path.join(out, 'latest.json'), signaturePath: path.join(out, 'latest.json.sig') })
    const before = readFileSync(path.join(out, 'latest.json'))
    await expect(run(args)).rejects.toThrow('拒绝覆盖')
    expect(readFileSync(path.join(out, 'latest.json')).equals(before)).toBe(true)
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])

    const half = path.join(directory, 'half')
    mkdirSync(half)
    writeFileSync(path.join(half, 'latest.json.sig'), 'old signature')
    await expect(run(['--key', keyFile, '--installer', sample.file, '--out', half])).rejects.toThrow('拒绝覆盖')
    expect(readFileSync(path.join(half, 'latest.json.sig'), 'utf8')).toBe('old signature')
  })

  it('私钥文件无法读取、无法解析或不是 Ed25519 时失败，不留下任何输出，也不回显私钥文件内容', async () => {
    const sample = writeInstaller(installerName())
    const pem = appKey.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    const body = pem.split('\n').find((line) => line.length > 40) ?? 'PRIVATE KEY'
    const garbage = path.join(directory, 'garbage.pem')
    writeFileSync(garbage, 'not a key at all, but a secret looking line: ALLENBY')
    const rsaFile = path.join(directory, 'rsa.pem')
    writeFileSync(rsaFile, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }))
    const missing = path.join(directory, 'missing.pem')
    const cases: Array<[string, string]> = [[garbage, '无法解析'], [rsaFile, '不是 Ed25519'], [missing, '无法读取']]
    for (const [index, [keyFile, message]] of cases.entries()) {
      const out = path.join(directory, `out-${index}`)
      const failure = await runFailure(['--key', keyFile, '--installer', sample.file, '--out', out])
      expect(failure.message, keyFile).toContain(message)
      for (const secret of [body, 'BEGIN', 'ALLENBY', 'MII']) expect(failure.message, keyFile).not.toContain(secret)
      expect(listFiles(out)).toEqual([])
    }
  })

  it('安装包文件名不符合约定、版本或架构与文件名不一致、文件不存在、为空或是目录时失败，不留下输出', async () => {
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const odd = writeInstaller('setup.exe')
    const good = writeInstaller(installerName())
    const empty = writeInstaller(`empty/${installerName()}`, 0)
    const folder = path.join(directory, 'folder', installerName())
    mkdirSync(folder, { recursive: true })
    const missing = path.join(directory, 'missing', installerName())
    const cases: Array<[string[], string]> = [
      [['--installer', odd.file], '文件名不符合约定'],
      [['--installer', good.file, '--version', '1.10.4'], '版本号 1.10.4 与安装包文件名里的 1.10.3 不一致'],
      [['--installer', good.file, '--arch', 'arm64'], '架构 arm64 与安装包文件名里的 x64 不一致'],
      [['--installer', good.file, '--arch', 'ppc'], '不支持的 Windows 架构'],
      [['--installer', missing], '安装包不存在或无法读取'],
      [['--installer', folder], '安装包不是普通文件'],
      [['--installer', empty.file], '安装包是空文件'],
      [['--installer', good.file, '--channel', 'beta'], '不支持的更新通道'],
      [['--installer', good.file, '--released-at', 'yesterday'], '发布时间必须是 UTC'],
      [['--installer', good.file, '--notes', 'x'.repeat(2049)], '更新说明超过长度上限'],
    ]
    for (const [index, [args, message]] of cases.entries()) {
      const out = path.join(directory, `out-${index}`)
      expect((await runFailure(['--key', keyFile, '--out', out, ...args])).message, args.join(' ')).toContain(message)
      expect(listFiles(out), args.join(' ')).toEqual([])
    }
  })

  it('缺少必填参数、参数未知、多出位置参数或更新说明给两份时给出用法并失败', async () => {
    const sample = writeInstaller(installerName())
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const cases: Array<[string[], string]> = [
      [[], '--key'],
      [['--key', keyFile], '--installer'],
      [['--installer', sample.file], '--key'],
      [['--key', keyFile, '--installer', sample.file], '--out'],
      [['--key', keyFile, '--installer', sample.file, '--out', path.join(directory, 'a'), '--bogus', '1'], '--bogus'],
      [['--key', keyFile, '--installer', sample.file, '--out', path.join(directory, 'b'), 'extra'], '用法'],
      [['--key', keyFile, '--installer', sample.file, '--out', path.join(directory, 'c'), '--notes', '一', '--notes-file', '二'], '只能给一个'],
    ]
    for (const [args, message] of cases) {
      const failure = await runFailure(args)
      expect(failure.message, args.join(' ')).toContain('用法')
      expect(failure.message, args.join(' ')).toContain(message)
    }
    for (const name of ['a', 'b', 'c']) expect(listFiles(path.join(directory, name))).toEqual([])
  })

  it('版本与架构默认取自文件名；更新说明换行统一为 LF；可选通道与发布时间', async () => {
    const arm = writeInstaller(installerName('1.11.0', 'arm64'))
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const notes = path.join(directory, 'notes.txt')
    writeFileSync(notes, '  第一行\r\n第二行\r\n')
    const out = path.join(directory, 'out')
    const summary = await run([
      '--key', keyFile, '--installer', arm.file, '--out', out, '--channel', 'test', '--notes-file', notes, '--released-at', '2026-12-05T06:00:00Z',
    ])
    expect(summary).toMatchObject({
      product: 'MolDesign', channel: 'test', version: '1.11.0', arch: 'arm64', publicKeyFingerprint: appKey.fingerprint,
      file: { name: installerName('1.11.0', 'arm64'), size: SAMPLE_SIZE, sha512: createHash('sha512').update(arm.bytes).digest('hex') },
    })
    expect(listFiles(out)).toEqual(['test.json', 'test.json.sig'])
    const update = verifyUpdateManifest(
      { manifest: readFileSync(path.join(out, 'test.json')), signature: readFileSync(path.join(out, 'test.json.sig')) },
      { publicKey: appKey.publicKeyBase64, product: 'MolDesign', channel: 'test', arch: 'arm64', currentVersion: CURRENT_VERSION },
    )
    expect(update).toMatchObject({ version: '1.11.0', arch: 'arm64', channel: 'test', releaseNotes: '第一行\n第二行' })
    expect(update.manifest.releasedAt).toBe('2026-12-05T06:00:00Z')
    await expect(update.verifyFile(arm.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })

    const binary = path.join(directory, 'notes.bin')
    writeFileSync(binary, Buffer.from([0xFF, 0xFE, 0x61]))
    const badNotes = path.join(directory, 'bad-notes')
    await expect(run(['--key', keyFile, '--installer', arm.file, '--out', badNotes, '--notes-file', binary])).rejects.toThrow('UTF-8')
    expect(listFiles(badNotes)).toEqual([])
  })

  it('大小相同内容不同的两个安装包得到不同的摘要，各自只通过自己的文件', async () => {
    const first = writeInstaller(`a/${installerName()}`)
    const second = writeTwin(first, `b/${installerName()}`)
    const firstSigned = await signUpdateManifest({ privateKey: appKey.privateKey, installer: first.file })
    const secondSigned = await signUpdateManifest({ privateKey: appKey.privateKey, installer: second.file })
    expect(firstSigned.manifest.file.size).toBe(secondSigned.manifest.file.size)
    expect(firstSigned.manifest.file.sha512).not.toBe(secondSigned.manifest.file.sha512)
    const firstUpdate = verifyUpdateManifest(inputOf(firstSigned), expectation())
    const secondUpdate = verifyUpdateManifest(inputOf(secondSigned), expectation())
    await expect(firstUpdate.verifyFile(first.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
    expect(await fileRejectsWith(firstUpdate, second.file)).toBe('digest-mismatch')
    await expect(secondUpdate.verifyFile(second.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
    expect(await fileRejectsWith(secondUpdate, first.file)).toBe('digest-mismatch')
  })

  it('写入第二步失败时撤回第一步，目录里不留下半套产物', async () => {
    const { signed } = await signedSample()
    const out = path.join(directory, 'out')
    mkdirSync(out)
    const renames: string[][] = []
    const failing: UpdateManifestWriter = {
      ...writerForTest(),
      rename: (from, to) => {
        renames.push([path.basename(from), path.basename(to)])
        if (path.basename(to) === 'latest.json') return Promise.reject(new Error('disk removed'))
        return writerForTest().rename(from, to)
      },
    }
    await expect(writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText, failing)).rejects.toThrow('disk removed')
    expect(renames.map(([, to]) => to)).toEqual(['latest.json.sig', 'latest.json'])
    expect(listFiles(out)).toEqual([])
  })

  it('临时文件写入失败时不产生正式文件', async () => {
    const { signed } = await signedSample()
    const out = path.join(directory, 'out')
    mkdirSync(out)
    let writes = 0
    const failing: UpdateManifestWriter = {
      ...writerForTest(),
      writeTemporaryFile: (target, bytes) => {
        writes += 1
        if (writes === 2) return Promise.reject(new Error('disk full'))
        return writerForTest().writeTemporaryFile(target, bytes)
      },
    }
    await expect(writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText, failing)).rejects.toThrow('disk full')
    expect(listFiles(out)).toEqual([])
  })

  it('输出目录里有上次未完成的临时文件时提示但不失败', async () => {
    const sample = writeInstaller(installerName())
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const out = path.join(directory, 'out')
    mkdirSync(out)
    writeFileSync(path.join(out, 'latest.json.abc.tmp'), 'half')
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      expect((await run(['--key', keyFile, '--installer', sample.file, '--out', out])).version).toBe(NEW_VERSION)
      expect(stderr.mock.calls.map(([chunk]) => String(chunk)).join('')).toContain('未完成')
    } finally {
      stderr.mockRestore()
    }
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.abc.tmp', 'latest.json.sig'])
  })

  it('工具函数只接受 Ed25519 私钥和非空安装包，签名与公钥格式固定', async () => {
    const sample = writeInstaller(installerName(), 10)
    const { privateKey: rsaKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    await expect(signUpdateManifest({ privateKey: rsaKey, installer: sample.file })).rejects.toThrow('Ed25519')
    await expect(signUpdateManifest({ privateKey: appKey.privateKey, installer: sample.file, releasedAt: 'yesterday' })).rejects.toThrow(UpdateSignError)
    const signed = await signUpdateManifest({ privateKey: appKey.privateKey, installer: sample.file, channel: 'beta' as unknown as 'latest' }).catch((error: unknown) => error)
    expect(signed).toBeInstanceOf(UpdateSignError)
    const ok = await signUpdateManifest({ privateKey: appKey.privateKey, installer: sample.file })
    expect(ok.signature).toHaveLength(64)
    expect(ok.signatureText).toBe(`${ok.signature.toString('base64')}\n`)
    expect(ok.publicKeyBase64).toBe(appKey.publicKeyBase64)
    expect(ok.publicKeyFingerprint).toBe(appKey.fingerprint)
    expect(ok.manifestBytes.toString('utf8')).toMatch(/"size": 10,\n/)
  })
})

describe('并发签署、写入锁与边界（B7-01C 续修）', { timeout: TEST_TIMEOUT }, () => {
  /** 读回目录里的一对正式文件并验签。 */
  const verifyPair = (out: string, channel = 'latest') => verifyUpdateManifest(
    { manifest: readFileSync(path.join(out, `${channel}.json`)), signature: readFileSync(path.join(out, `${channel}.json.sig`)) },
    expectation(channel === 'test' ? { channel: 'test' } : {}),
  )
  const digestOf = (sample: { bytes: Buffer }): string => createHash('sha512').update(sample.bytes).digest('hex')
  const signWith = (file: string, key = appKey) => signUpdateManifest({ privateKey: key.privateKey, installer: file })

  it('两个写入者交错时后者必须明确失败，先到的一对产物不被覆盖', async () => {
    const first = await signedSample()
    const twin = writeTwin(first, `twin/${installerName()}`)
    const second = await signWith(twin.file)
    const out = path.join(directory, 'out')

    const aAtWrite = latch()
    const bAtRename = latch()
    const aSigRenamed = latch()
    const aSettled = latch()
    const bDone = latch()
    const bSettled = latch()

    // 甲：通过存在性检查后停住，等乙走到签名改名，或乙已经结束。
    const writeA = writeUpdateManifestFiles(out, 'latest', first.signed.manifestBytes, first.signed.signatureText, gatedWriter({
      beforeFirstWrite: async () => {
        aAtWrite.open()
        await Promise.race([bAtRename.promise, bSettled.promise])
      },
      afterSignatureRename: async () => {
        aSigRenamed.open()
        await Promise.race([bDone.promise, bSettled.promise])
      },
    })).finally(() => aSettled.open())
    await withTimeout(aAtWrite.promise, '甲到达临时文件写入')

    // 乙：改名签名之前等甲先改完签名。两者之间没有互斥时，最后落下的是「甲的清单配乙的签名」。
    const writeB = writeUpdateManifestFiles(out, 'latest', second.manifestBytes, second.signatureText, gatedWriter({
      beforeSignatureRename: async () => {
        bAtRename.open()
        await Promise.race([aSigRenamed.promise, aSettled.promise])
      },
    })).then(
      () => 'fulfilled' as const,
      (error: unknown) => error,
    ).finally(() => bSettled.open())
    const outcomeB = await withTimeout(writeB, '乙结束')
    await withTimeout(writeA, '甲结束')

    expect(outcomeB, '乙必须明确失败，不能覆盖甲的产物').toBeInstanceOf(UpdateSignError)
    expect((outcomeB as Error).message).toContain('锁')
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])
    const update = verifyPair(out)
    expect(update.fileSha512).toBe(first.signed.manifest.file.sha512)
    await expect(update.verifyFile(first.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
    expect(await fileRejectsWith(update, twin.file)).toBe('digest-mismatch')
  })

  it('两个独立进程写同一通道：持有锁的一方成功，另一方明确失败，最终产物属于成功者', async () => {
    const winner = await signedSample()
    const loser = writeTwin(winner, `twin/${installerName()}`)
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const out = path.join(directory, 'out')
    const holder = spawnHoldingWriter(out, winner.signed)
    try {
      await holder.locked
      const held = listFiles(out)
      expect(held).toContain('latest.json.lock')
      expect(held).not.toContain('latest.json')
      expect(held).not.toContain('latest.json.sig')
      // 另一个进程用真实的命令行写同一个通道，被锁挡住，目录里没有任何变化。
      const rejected = await runSigner(['--key', keyFile, '--installer', loser.file, '--out', out])
      expect(rejected.code).toBe(1)
      expect(rejected.stdout).toBe('')
      expect(rejected.stderr).toContain('锁')
      expect(listFiles(out)).toEqual(held)
      const finished = await holder.release()
      expect(finished.code).toBe(0)
      expect(finished.stderr).toBe('')
    } finally {
      holder.kill()
      await holder.exited.catch(() => undefined)
    }
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])
    const update = verifyPair(out)
    expect(update.fileSha512).toBe(winner.signed.manifest.file.sha512)
    expect(update.fileSha512).not.toBe(digestOf(loser))
    await expect(update.verifyFile(winner.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
    expect(await fileRejectsWith(update, loser.file)).toBe('digest-mismatch')
  })

  it('两个真实的命令行进程同时写同一通道：恰有一个成功，最终一对文件相符且属于成功者', async () => {
    const first = writeInstaller(`a/${installerName()}`)
    const twin = writeTwin(first, `b/${installerName()}`)
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const out = path.join(directory, 'out')
    const attempts = await Promise.all([first, twin].map((sample) => runSigner(['--key', keyFile, '--installer', sample.file, '--out', out])))
    const succeeded = attempts.filter((result) => result.code === 0)
    const failed = attempts.filter((result) => result.code !== 0)
    expect(succeeded).toHaveLength(1)
    expect(failed).toHaveLength(1)
    expect(failed[0].code).toBe(1)
    expect(failed[0].stdout).toBe('')
    // 后到的一方要么被锁挡住，要么因为正式文件已存在而被拒绝。
    expect(failed[0].stderr).toMatch(/锁|拒绝覆盖/)
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])
    const update = verifyPair(out)
    expect(update.fileSha512).toBe(JSON.parse(succeeded[0].stdout).file.sha512)
    const winner = [first, twin].find((sample) => digestOf(sample) === update.fileSha512) ?? twin
    const loser = [first, twin].find((sample) => sample !== winner) ?? first
    await expect(update.verifyFile(winner.file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
    expect(await fileRejectsWith(update, loser.file)).toBe('digest-mismatch')
  })

  it('写入进程被强制终止后留下锁：下一次签署明确失败并提示检查，不覆盖也不强删', async () => {
    const winner = await signedSample()
    const twin = writeTwin(winner, `twin/${installerName()}`)
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const out = path.join(directory, 'out')
    const holder = spawnHoldingWriter(out, winner.signed)
    try {
      await holder.locked
    } finally {
      holder.kill()
      await holder.exited.catch(() => undefined)
    }
    const lock = path.join(out, 'latest.json.lock')
    const lockBefore = readFileSync(lock, 'utf8')
    expect(lockBefore).toContain('channel: latest')
    expect(lockBefore).toMatch(/pid: \d+/)
    const leftBehind = listFiles(out)
    expect(leftBehind).toContain('latest.json.lock')
    expect(leftBehind).not.toContain('latest.json')

    const attempt = await runSigner(['--key', keyFile, '--installer', twin.file, '--out', out])
    expect(attempt.code).toBe(1)
    expect(attempt.stdout).toBe('')
    expect(attempt.stderr).toContain('latest.json.lock')
    expect(attempt.stderr).toContain('手动删除')
    expect(listFiles(out)).toEqual(leftBehind)
    expect(readFileSync(lock, 'utf8')).toBe(lockBefore)

    // 确认没有签署进程在跑之后手动清理，再签署就成功。
    for (const name of leftBehind) rmSync(path.join(out, name))
    const retry = await runSigner(['--key', keyFile, '--installer', twin.file, '--out', out])
    expect(retry.code).toBe(0)
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])
    expect(verifyPair(out).fileSha512).toBe(digestOf(twin))
  })

  it('目录里有遗留的锁时明确失败并提示检查，不按时间强删；手动删除后可以重试', async () => {
    const { file, signed } = await signedSample()
    const out = path.join(directory, 'out')
    mkdirSync(out)
    const lock = path.join(out, 'latest.json.lock')
    writeFileSync(lock, 'pid 4242 的遗留锁')
    const ancient = new Date('2020-01-01T00:00:00Z')
    utimesSync(lock, ancient, ancient)

    await expect(writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText)).rejects.toThrow('锁')
    const keyFile = writeKeyFile('keys/release-key.pem', appKey)
    const attempt = await runFailure(['--key', keyFile, '--installer', file, '--out', out])
    expect(attempt.message).toContain('latest.json.lock')
    expect(attempt.message).toContain('手动删除')
    expect(listFiles(out)).toEqual(['latest.json.lock'])
    expect(readFileSync(lock, 'utf8')).toBe('pid 4242 的遗留锁')
    expect(statSync(lock).mtimeMs).toBe(ancient.getTime())

    rmSync(lock)
    await writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText)
    expect(listFiles(out)).toEqual(['latest.json', 'latest.json.sig'])
    expect(verifyPair(out).isNewer).toBe(true)
  })

  it('已有一份或一对正式文件时拒绝且原字节不变，锁不会留下', async () => {
    const { signed } = await signedSample()
    const intruder = await signUpdateManifest({ privateKey: otherKey.privateKey, installer: (await signedSample('1.10.4')).file, releasedAt: '2026-12-05T06:00:00Z' })
    const existingSets = [['latest.json'], ['latest.json.sig'], ['latest.json', 'latest.json.sig']]
    for (const [index, existing] of existingSets.entries()) {
      const out = path.join(directory, `out-${index}`)
      mkdirSync(out)
      for (const name of existing) writeFileSync(path.join(out, name), `original ${name}`)
      const before = existing.map((name) => readFileSync(path.join(out, name)))
      await expect(writeUpdateManifestFiles(out, 'latest', intruder.manifestBytes, intruder.signatureText)).rejects.toThrow('拒绝覆盖')
      expect(listFiles(out), existing.join(',')).toEqual([...existing].sort())
      for (const [position, name] of existing.entries()) {
        expect(readFileSync(path.join(out, name)).equals(before[position]), name).toBe(true)
      }
    }
  })

  it('首次写入或第二次改名失败时不遗留本次的任何产物，随后可以重试', async () => {
    const { file, signed } = await signedSample()
    const firstWrite = path.join(directory, 'first-write')
    let writes = 0
    const failFirstWrite: UpdateManifestWriter = {
      ...defaultUpdateManifestWriter,
      writeTemporaryFile: async () => { writes += 1; throw new Error('disk full') },
    }
    await expect(writeUpdateManifestFiles(firstWrite, 'latest', signed.manifestBytes, signed.signatureText, failFirstWrite)).rejects.toThrow('disk full')
    expect(writes).toBe(1)
    expect(listFiles(firstWrite)).toEqual([])
    await writeUpdateManifestFiles(firstWrite, 'latest', signed.manifestBytes, signed.signatureText)
    expect(listFiles(firstWrite)).toEqual(['latest.json', 'latest.json.sig'])
    expect(verifyPair(firstWrite).isNewer).toBe(true)

    const secondRename = path.join(directory, 'second-rename')
    let renames = 0
    const failSecondRename: UpdateManifestWriter = {
      ...defaultUpdateManifestWriter,
      rename: async (from, to) => {
        renames += 1
        if (renames === 2) throw new Error('disk removed')
        await defaultUpdateManifestWriter.rename(from, to)
      },
    }
    await expect(writeUpdateManifestFiles(secondRename, 'latest', signed.manifestBytes, signed.signatureText, failSecondRename)).rejects.toThrow('disk removed')
    expect(renames).toBe(2)
    expect(listFiles(secondRename)).toEqual([])
    await writeUpdateManifestFiles(secondRename, 'latest', signed.manifestBytes, signed.signatureText)
    const update = verifyPair(secondRename)
    expect(update.isNewer).toBe(true)
    await expect(update.verifyFile(file)).resolves.toMatchObject({ size: SAMPLE_SIZE })
  })

  it('不同目录、不同通道各用各的锁，互不阻塞', async () => {
    const { file, signed } = await signedSample()
    const testChannel = await signUpdateManifest({ privateKey: appKey.privateKey, installer: file, channel: 'test', releasedAt: '2026-12-05T06:00:00Z' })
    const held = path.join(directory, 'held')
    const other = path.join(directory, 'other')
    const aAtWrite = latch()
    const release = latch()
    const holding = writeUpdateManifestFiles(held, 'latest', signed.manifestBytes, signed.signatureText, gatedWriter({
      beforeFirstWrite: async () => {
        aAtWrite.open()
        await release.promise
      },
    }))
    await withTimeout(aAtWrite.promise, '甲持有锁')
    expect(listFiles(held)).toContain('latest.json.lock')
    // 另一个目录的同一通道、同一目录的另一通道都不受影响。
    await writeUpdateManifestFiles(other, 'latest', signed.manifestBytes, signed.signatureText)
    await writeUpdateManifestFiles(held, 'test', testChannel.manifestBytes, testChannel.signatureText)
    expect(listFiles(held).filter((name) => name.endsWith('.json') || name.endsWith('.json.sig'))).toEqual(['test.json', 'test.json.sig'])
    release.open()
    await withTimeout(holding, '甲结束')
    expect(listFiles(held)).toEqual(['latest.json', 'latest.json.sig', 'test.json', 'test.json.sig'])
    expect(listFiles(other)).toEqual(['latest.json', 'latest.json.sig'])
    expect(verifyPair(held, 'test').channel).toBe('test')
    expect(verifyPair(held).channel).toBe('latest')
    expect(verifyPair(other).channel).toBe('latest')
  })

  it('写入函数只接受白名单里的通道，通道字符串不能指向别的路径', async () => {
    const { signed } = await signedSample()
    const out = path.join(directory, 'out')
    const before = listFiles(directory)
    for (const channel of ['../escape', '..', '', 'LATEST', 'latest ', 'latest/../x', 'latest.json', path.join(directory, 'abs'), undefined, null]) {
      await expect(
        writeUpdateManifestFiles(out, channel as 'latest', signed.manifestBytes, signed.signatureText),
        String(channel),
      ).rejects.toThrow(UpdateSignError)
    }
    expect(existsSync(out), '通道不合法时不创建输出目录').toBe(false)
    expect(listFiles(directory)).toEqual(before)
  })

  it('安装包超过大小上限时在读取前拒绝，签署端与验签端用同一个上限', async () => {
    const sample = writeInstaller(installerName())
    // 不造大文件：只把取到的大小换成超限值。
    const oversized = statSync(sample.file)
    oversized.size = MAX_INSTALLER_BYTES + 1
    vi.mocked(stat).mockResolvedValueOnce(oversized)
    const failure = await signWith(sample.file).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(UpdateSignError)
    expect((failure as Error).message).toContain(String(MAX_INSTALLER_BYTES))
    expect(vi.mocked(createReadStream), '超限样本不应被读取').not.toHaveBeenCalled()

    const ok = await signWith(sample.file)
    expect(vi.mocked(createReadStream)).toHaveBeenCalledTimes(1)
    expect(ok.manifest.file.size).toBe(SAMPLE_SIZE)

    const text = signedText(ok)
    expect(verifyUpdateManifest(craft(editManifest(text, (record) => { record.file = { ...fileOf(record), size: MAX_INSTALLER_BYTES } })), expectation()).fileSize).toBe(MAX_INSTALLER_BYTES)
    expect(rejectsWith(craft(editManifest(text, (record) => { record.file = { ...fileOf(record), size: MAX_INSTALLER_BYTES + 1 } })))).toBe('invalid-field')
  })

  it('签名文件超过 90 字节时在解码前拒绝；88 字节及末尾 LF、CRLF 都接受', async () => {
    const { signed } = await signedSample()
    const base64 = signed.signature.toString('base64')
    const legal: Array<[string, string]> = [['88 字节', base64], ['末尾 LF', `${base64}\n`], ['末尾 CRLF', `${base64}\r\n`]]
    for (const [label, text] of legal) {
      expect(Buffer.byteLength(text), label).toBeLessThanOrEqual(90)
      expect(verifyUpdateManifest({ manifest: signed.manifestBytes, signature: Buffer.from(text) }, expectation()).version, label).toBe(NEW_VERSION)
    }
    const tooLong: Array<[string, Buffer]> = [
      ['91 字节', Buffer.from(`${base64}\n\n\n`)],
      ['后面接清单内容', Buffer.concat([Buffer.from(`${base64}\n`), signed.manifestBytes])],
      ['1 MiB', Buffer.alloc(1024 * 1024, 0x41)],
    ]
    for (const [label, signature] of tooLong) {
      expect(signature.byteLength, label).toBeGreaterThan(90)
      expect(rejectsWith({ manifest: signed.manifestBytes, signature }, {}, label), label).toBe('invalid-signature')
    }
    // 90 字节以内的其他写法同样不接受。
    const malformed: Array<[string, Buffer]> = [
      ['两个换行', Buffer.from(`${base64}\n\n`)],
      ['换行前多一个空格', Buffer.from(`${base64} \n`)],
      ['只有一个回车', Buffer.from(`${base64}\r`)],
      ['少一位', Buffer.from(`${base64.slice(0, 86)}=\n`)],
    ]
    for (const [label, signature] of malformed) {
      expect(signature.byteLength, label).toBeLessThanOrEqual(90)
      expect(rejectsWith({ manifest: signed.manifestBytes, signature }, {}, label), label).toBe('invalid-signature')
    }
  })

  it('锁没能删除时明确报错；取锁时「已存在」以外的错误照常抛出，不写任何文件', async () => {
    const { signed } = await signedSample()
    const lockKept: UpdateManifestWriter = {
      ...defaultUpdateManifestWriter,
      remove: async (target) => {
        if (target.endsWith('.lock')) throw new Error('sharing violation')
        await defaultUpdateManifestWriter.remove(target)
      },
    }
    // 正式文件已经写全，只是锁删不掉：必须让调用方知道。
    const written = path.join(directory, 'written')
    await expect(writeUpdateManifestFiles(written, 'latest', signed.manifestBytes, signed.signatureText, lockKept)).rejects.toThrow('锁文件没能删除')
    expect(listFiles(written)).toEqual(['latest.json', 'latest.json.lock', 'latest.json.sig'])
    expect(verifyPair(written).isNewer).toBe(true)
    // 写入本身失败、锁也删不掉：保留写入失败的原因。
    const broken = path.join(directory, 'broken')
    const failing = { ...lockKept, writeTemporaryFile: async () => { throw new Error('disk full') } }
    await expect(writeUpdateManifestFiles(broken, 'latest', signed.manifestBytes, signed.signatureText, failing)).rejects.toThrow('disk full')
    expect(listFiles(broken)).toEqual(['latest.json.lock'])
    const denied = path.join(directory, 'denied')
    mkdirSync(denied)
    const cannotLock: UpdateManifestWriter = { ...defaultUpdateManifestWriter, createLock: async () => { throw new Error('EACCES') } }
    await expect(writeUpdateManifestFiles(denied, 'latest', signed.manifestBytes, signed.signatureText, cannotLock)).rejects.toThrow('EACCES')
    expect(listFiles(denied)).toEqual([])
  })

  it('清单临时文件名已被别人占用：明确失败，别人的字节不动，本次只清掉自己的锁', async () => {
    const { signed } = await signedSample()
    const out = path.join(directory, 'out')
    let occupied = ''
    const colliding: UpdateManifestWriter = {
      ...defaultUpdateManifestWriter,
      writeTemporaryFile: async (target, bytes) => {
        // 别人先占住本次要用的临时文件名，再走真实的独占创建。
        writeFileSync(target, 'simulated-other-owner', { flag: 'wx' })
        occupied = target
        await defaultUpdateManifestWriter.writeTemporaryFile(target, bytes)
      },
    }
    await expect(writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText, colliding)).rejects.toThrow(UpdateSignError)
    expect(readFileSync(occupied, 'utf8')).toBe('simulated-other-owner')
    expect(listFiles(out)).toEqual([path.basename(occupied)])
  })

  it('签名临时文件名已被别人占用：明确失败，别人的字节不动，本次已写的临时文件和锁被清理', async () => {
    const { signed } = await signedSample()
    const out = path.join(directory, 'out')
    let writes = 0
    let occupied = ''
    let ownTemporary = ''
    const colliding: UpdateManifestWriter = {
      ...defaultUpdateManifestWriter,
      writeTemporaryFile: async (target, bytes) => {
        writes += 1
        if (writes === 2) {
          writeFileSync(target, 'simulated-other-owner', { flag: 'wx' })
          occupied = target
        } else {
          ownTemporary = target
        }
        await defaultUpdateManifestWriter.writeTemporaryFile(target, bytes)
      },
    }
    await expect(writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText, colliding)).rejects.toThrow(UpdateSignError)
    expect(writes).toBe(2)
    expect(readFileSync(occupied, 'utf8')).toBe('simulated-other-owner')
    expect(existsSync(ownTemporary), '本次写的清单临时文件应被清理').toBe(false)
    expect(listFiles(out)).toEqual([path.basename(occupied)])
    expect(listFiles(out).some((name) => name.endsWith('.lock'))).toBe(false)
  })

  it('临时文件写到一半失败：由持有句柄的一方清掉自己刚建的文件，不留半截文件', async () => {
    // FileHandle 类在运行时没有导出，从一个真实句柄上取原型，注入一次写入失败。
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const probeFile = path.join(directory, 'probe')
    writeFileSync(probeFile, 'x')
    const probe = await actual.open(probeFile, 'r')
    const handlePrototype = Object.getPrototypeOf(probe) as { writeFile: (data: Uint8Array) => Promise<void> }
    await probe.close()
    const target = path.join(directory, 'half-written.tmp')
    const failing = vi.spyOn(handlePrototype, 'writeFile').mockRejectedValueOnce(new Error('disk full'))
    try {
      await expect(defaultUpdateManifestWriter.writeTemporaryFile(target, Buffer.from('abc'))).rejects.toThrow('disk full')
    } finally {
      failing.mockRestore()
    }
    expect(existsSync(target)).toBe(false)
    // 名字已被占用时不写入、不删除，明确失败。
    writeFileSync(target, 'someone else')
    await expect(defaultUpdateManifestWriter.writeTemporaryFile(target, Buffer.from('abc'))).rejects.toThrow(UpdateSignError)
    expect(readFileSync(target, 'utf8')).toBe('someone else')
  })

  it('改名成功后不再持有旧临时文件名：别人之后放在该名字下的文件不会被清理', async () => {
    const { signed } = await signedSample()
    const out = path.join(directory, 'out')
    const lateComers: string[] = []
    const racing: UpdateManifestWriter = {
      ...defaultUpdateManifestWriter,
      rename: async (from, to) => {
        await defaultUpdateManifestWriter.rename(from, to)
        // 刚改完名，别人立刻占用旧的名字。
        writeFileSync(from, 'created-by-someone-else-after-rename', { flag: 'wx' })
        lateComers.push(from)
      },
    }
    await writeUpdateManifestFiles(out, 'latest', signed.manifestBytes, signed.signatureText, racing)
    expect(lateComers).toHaveLength(2)
    for (const file of lateComers) expect(readFileSync(file, 'utf8')).toBe('created-by-someone-else-after-rename')
    expect(listFiles(out)).toEqual([
      path.basename(lateComers[0]), path.basename(lateComers[1]), 'latest.json', 'latest.json.sig',
    ].sort())
    expect(verifyPair(out).isNewer).toBe(true)
  })
})
