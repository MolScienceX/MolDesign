import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { signUpdateManifest } from '../../scripts/sign-update-manifest.mjs'
import { MAX_MANIFEST_BYTES, MAX_SIGNATURE_BYTES } from '../../shared/updateManifestFormat.mjs'
import {
  WindowsUpdateBackend,
  defaultUpdateFileSystem,
  updateFetchResponse,
  type UpdateCheckResult,
  type UpdateDownloadResult,
  type UpdateFailure,
  type UpdateFetch,
  type UpdateFileSystem,
  type UpdateIoOptions,
  type UpdateRequestInit,
  type UpdateTrustedConfig,
  type UpdateWriteHandle,
  type VerifiedInstaller,
} from '../../shells/electron/main/updates/windowsUpdateBackend'
import { readWindowsFileVersion } from '../../shells/electron/main/updates/windowsFileVersion'
import { buildWindowsExecutable } from './windowsPeFixture'

/**
 * B7-01D-1：用离线响应和流、临时密钥、临时缓存演练更新后端。
 * 密钥只在内存里生成，不落盘；安装包样本是合成的 PE 文件，只读取、不执行。
 */

const BASE_URL = 'https://updates.example.invalid/releases/'
const CDN = 'https://cdn.example.invalid'
const MANIFEST_PATH = '/releases/latest.json'
const SIGNATURE_PATH = '/releases/latest.json.sig'
const CURRENT_VERSION = '1.10.2'
const NEW_VERSION = '1.10.3'
const PACKAGE_SIZE = 300_003
const CHUNK = 64 * 1024
const MACHINES = { x64: 0x8664, ia32: 0x014c, arm64: 0xaa64 } as const
type Arch = keyof typeof MACHINES

interface TestKey {
  privateKey: KeyObject
  publicKeyBase64: string
}

interface Release {
  readonly fileName: string
  readonly bytes: Buffer
  readonly manifest: Buffer
  readonly signature: Buffer
  readonly sha512: string
}

interface StreamPlan {
  readonly bytes: Buffer
  readonly chunkSize: number
  /** 发出这么多块之后让流传输出错，模拟连接中断。 */
  readonly breakAfter?: number
  /** 发出 after 块之后等待放行，用来把下载停在半途。 */
  readonly gate?: { readonly after: number; readonly opened: Promise<void> }
}

interface Reply {
  readonly status?: number
  readonly headers?: Record<string, string>
  readonly body?: StreamPlan | Buffer | null
  /** fetch 直接抛出的错误。 */
  readonly error?: Error
  /** 迟迟不返回，直到请求被中止。 */
  readonly hold?: boolean
  /** fetch 实现自己跟随过跳转。 */
  readonly redirected?: boolean
}

interface Source {
  /** 每次请求的地址和参数，按先后次序。 */
  readonly calls: Array<{ url: string; init: UpdateRequestInit }>
  /** 正文实际被读走的块数。 */
  pulls: number
  serve(pathname: string, reply: () => Reply): void
  fetch: UpdateFetch
}

interface FileSystemLog {
  readonly created: string[]
  readonly renamed: Array<[string, string]>
  readonly removed: string[]
  readonly madeDirectories: string[]
  readonly removedDirectories: string[]
}

interface Harness {
  backend: WindowsUpdateBackend
  source: Source
  files: FileSystemLog
}

// 每个用例一套临时目录和缓存目录；测试密钥整套只生成一次。
let root: string
let cacheDirectory: string
let appKey: TestKey
let otherKey: TestKey

const makeKey = (): TestKey => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicKeyBase64: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64') }
}

const trusted = (overrides: Partial<UpdateTrustedConfig> = {}): UpdateTrustedConfig => ({
  product: 'MolDesign', currentVersion: CURRENT_VERSION, arch: 'x64', channel: 'latest',
  publicKey: appKey.publicKeyBase64, baseUrl: BASE_URL, ...overrides,
})

/** 带上不合法的字段，看后端是否拒绝；返回 unknown，因为调用方不该能把它当成合法配置。 */
const untrusted = (overrides: object): unknown => ({ ...trusted(), ...overrides })

/** 带版本资源的安装包样本：PE 资源之后填伪随机字节，凑够流式下载用的体积。 */
function samplePackage(version: string, machine: number = MACHINES.x64): Buffer {
  const bytes = buildWindowsExecutable({ version, machine, size: PACKAGE_SIZE })
  for (let index = 0x1400; index < bytes.length; index += 1) bytes[index] = (index * 31 + 7) % 251
  return bytes
}

/** 造一个安装包样本并用临时私钥签署。样本只写进本用例的临时目录。 */
async function buildRelease(version: string, options: {
  arch?: Arch
  key?: TestKey
  /** 版本资源里的版本；默认与文件名一致。 */
  internalVersion?: string
  /** 整个安装包的内容；给出时不造 PE 样本。 */
  bytes?: Buffer
  releaseNotes?: string
  channel?: 'latest' | 'test'
} = {}): Promise<Release> {
  const arch = options.arch ?? 'x64'
  const fileName = `MolDesign-${version}-${arch}.exe`
  const bytes = options.bytes ?? samplePackage(options.internalVersion ?? version, MACHINES[arch])
  const file = path.join(root, 'source', fileName)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, bytes)
  const signed = await signUpdateManifest({
    privateKey: (options.key ?? appKey).privateKey,
    installer: file,
    ...(options.channel === undefined ? {} : { channel: options.channel }),
    ...(options.releaseNotes === undefined ? {} : { releaseNotes: options.releaseNotes }),
  })
  return {
    fileName,
    bytes,
    manifest: Buffer.from(signed.manifestBytes),
    signature: Buffer.from(signed.signatureText),
    sha512: signed.manifest.file.sha512,
  }
}

/** 真正的 fetch 在请求被中止时会让读取出错；离线流照做。 */
function streamOf(plan: StreamPlan | Buffer, signal: AbortSignal, source: Source): ReadableStream<Uint8Array> {
  const bytes = Buffer.isBuffer(plan) ? plan : plan.bytes
  const chunkSize = Buffer.isBuffer(plan) ? 16 : plan.chunkSize
  const breakAfter = Buffer.isBuffer(plan) ? undefined : plan.breakAfter
  const gate = Buffer.isBuffer(plan) ? undefined : plan.gate
  let offset = 0
  let sent = 0
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({
    start: (own) => { controller = own },
    async pull() {
      source.pulls += 1
      if (offset >= bytes.length) return controller.close()
      if (breakAfter !== undefined && sent >= breakAfter) return controller.error(Object.assign(new TypeError('terminated'), { code: 'ECONNRESET' }))
      if (gate && sent >= gate.after) await gate.opened
      const end = Math.min(offset + chunkSize, bytes.length)
      controller.enqueue(bytes.subarray(offset, end))
      offset = end
      sent += 1
    },
  })
  signal.addEventListener('abort', () => {
    try { controller.error(signal.reason) } catch { /* 已经关闭 */ }
  }, { once: true })
  return stream
}

function createSource(): Source {
  const routes = new Map<string, () => Reply>()
  // 没有登记答复的路径一律 404。
  const notFound = (): Reply => ({ status: 404 })
  const source: Source = {
    calls: [],
    pulls: 0,
    serve: (pathname, reply) => { routes.set(pathname, reply) },
    fetch: async (url, init) => {
      source.calls.push({ url: url.href, init })
      const reply = (routes.get(url.pathname) ?? notFound)()
      if (reply.hold) {
        await new Promise<never>((_, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
        })
      }
      if (reply.error) throw reply.error
      const body = reply.body === undefined || reply.body === null ? null : streamOf(reply.body, init.signal, source)
      const response = updateFetchResponse(new Response(body, { status: reply.status ?? 200, headers: reply.headers }))
      return reply.redirected ? { ...response, redirected: true } : response
    },
  }
  return source
}

/** 包住默认实现，记下建目录、独占创建、改名和删除；可再给写句柄做手脚，模拟磁盘错误。 */
function recordingFileSystem(log: FileSystemLog, decorate?: (file: string, handle: UpdateWriteHandle) => UpdateWriteHandle): UpdateFileSystem {
  const base = defaultUpdateFileSystem
  return {
    ensureDirectory: (directory) => base.ensureDirectory(directory),
    createDirectory: async (directory) => {
      log.madeDirectories.push(directory)
      await base.createDirectory(directory)
    },
    createFile: async (file) => {
      log.created.push(file)
      const handle = await base.createFile(file)
      return decorate ? decorate(file, handle) : handle
    },
    rename: async (from, to) => {
      log.renamed.push([from, to])
      await base.rename(from, to)
    },
    remove: async (file) => {
      log.removed.push(file)
      await base.remove(file)
    },
    removeDirectory: async (directory) => {
      log.removedDirectories.push(directory)
      await base.removeDirectory(directory)
    },
  }
}

const emptyLog = (): FileSystemLog => ({ created: [], renamed: [], removed: [], madeDirectories: [], removedDirectories: [] })

interface CreateOptions {
  /** null 表示没有配置；不写则用合法的默认配置。 */
  config?: unknown
  cache?: string
  source?: Source
  /** 给写句柄做手脚，模拟磁盘错误。 */
  decorate?: (file: string, handle: UpdateWriteHandle) => UpdateWriteHandle
  io?: UpdateIoOptions
}

function create(options: CreateOptions = {}): Harness {
  const source = options.source ?? createSource()
  const files = emptyLog()
  const backend = new WindowsUpdateBackend(options.config === undefined ? trusted() : options.config, options.cache ?? cacheDirectory, {
    fetch: source.fetch,
    fileSystem: recordingFileSystem(files, options.decorate),
    requestTimeoutMs: 1_000,
    idleTimeoutMs: 1_000,
    ...options.io,
  })
  return { backend, source, files }
}

function createGate(): { opened: Promise<void>; open: () => void } {
  let open!: () => void
  const opened = new Promise<void>((resolve) => { open = resolve })
  return { opened, open }
}

/** 登记清单、签名和安装包的正常答复，不触发任何操作。 */
function serveRelease(source: Source, release: Release): void {
  source.serve(MANIFEST_PATH, () => ({ body: release.manifest }))
  source.serve(SIGNATURE_PATH, () => ({ body: release.signature }))
  source.serve(`/releases/${release.fileName}`, () => ({ body: { bytes: release.bytes, chunkSize: CHUNK } }))
}

/** 登记答复并让后端走到有候选版本；给出 packageReply 时用它替换安装包的答复。 */
async function prepare(harness: Harness, release: Release, packageReply?: () => Reply): Promise<void> {
  serveRelease(harness.source, release)
  if (packageReply) harness.source.serve(`/releases/${release.fileName}`, packageReply)
  const result = await harness.backend.check()
  if (result.status !== 'available') throw new Error(`check 没有得到候选版本：${JSON.stringify(result)}`)
  // 清单和签名读完之后只数安装包读了多少块。
  harness.source.pulls = 0
}

const installerRequests = (source: Source): number => source.calls.filter((call) => call.url.endsWith('.exe')).length

function readyOf(result: UpdateDownloadResult): VerifiedInstaller {
  if (result.status !== 'ready') throw new Error(`下载没有就绪：${result.failure}`)
  return result.installer
}

function failureOf(result: UpdateCheckResult | UpdateDownloadResult): UpdateFailure {
  if (!('failure' in result)) throw new Error(`预期失败，实际是 ${result.status}`)
  return result.failure
}

/** 包住记录用的文件系统，在真正的改名之前和之后各插一步，用来在确定的时机做手脚。 */
function renameHook(before: () => void, after: () => void): UpdateFileSystem {
  const recorder = recordingFileSystem(emptyLog())
  return { ...recorder, rename: async (from, to) => { before(); await recorder.rename(from, to); after() } }
}

describe('Windows 更新后端（B7-01D-1）', { timeout: 30_000 }, () => {
  beforeAll(() => {
    appKey = makeKey()
    otherKey = makeKey()
  })

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'moldesign-update-backend-')))
    cacheDirectory = path.join(root, 'cache')
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const cacheEntries = (): string[] => (existsSync(cacheDirectory) ? readdirSync(cacheDirectory).sort() : [])

  /** 缓存根目录下的全部条目，子目录里的也列出来；用斜杠分隔的相对路径表示。 */
  const cacheTree = (directory: string = cacheDirectory): string[] => {
    if (!existsSync(directory)) return []
    const walk = (relative: string): string[] => readdirSync(path.join(directory, relative)).flatMap((name) => {
      const child = path.join(relative, name)
      return statSync(path.join(directory, child)).isDirectory() ? [child, ...walk(child)] : [child]
    })
    return walk('').map((entry) => entry.split(path.sep).join('/')).sort()
  }

  /** 就绪时缓存根下只有一个会话目录，里面只有这一个文件。 */
  const readyTree = (fileName: string): unknown[] => [
    expect.stringMatching(/^session-[0-9a-f]{24}$/),
    expect.stringMatching(new RegExp(`^session-[0-9a-f]{24}\\/${fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)),
  ]

  it('未配置时明确不可用，一次请求都不发，也不建缓存目录', async () => {
    const { backend, source } = create({ config: null })
    expect(backend.state).toBe('unavailable')
    expect(backend.configProblem).toEqual({ reason: 'not-configured', detail: '没有更新配置' })
    expect(await backend.check()).toEqual({ status: 'unavailable', failure: 'not-configured', detail: '没有更新配置' })
    expect(await backend.download()).toMatchObject({ status: 'unavailable', failure: 'not-configured' })
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'not-ready' })
    expect(source.calls).toHaveLength(0)
    expect(existsSync(cacheDirectory)).toBe(false)
  })

  it('可信配置不合法时同样不可用：HTTP 源、带凭据或缺斜杠的基址、坏的公钥、非稳定版版本号、错的产品、架构或通道', async () => {
    const bad: Array<[unknown, string]> = [
      [untrusted({ product: 'Other' }), '产品须为 MolDesign'],
      [untrusted({ baseUrl: 'http://updates.example.invalid/releases/' }), 'HTTPS'],
      [untrusted({ baseUrl: 'https://user:pw@updates.example.invalid/releases/' }), 'HTTPS'],
      [untrusted({ baseUrl: 'https://updates.example.invalid/releases/?token=1' }), 'HTTPS'],
      [untrusted({ baseUrl: 'https://updates.example.invalid/releases' }), '以 / 结尾'],
      [untrusted({ publicKey: 'AAAA' }), '公钥'],
      [untrusted({ currentVersion: '1.10.3-beta.1' }), '稳定版'],
      [untrusted({ arch: 'arm64e' }), '架构'],
      [untrusted({ channel: 'nightly' }), '通道'],
      [untrusted({ additionalOrigins: ['https://cdn.example.invalid/files'] }), 'HTTPS 源'],
    ]
    for (const [config, detail] of bad) {
      const { backend, source } = create({ config })
      expect(backend.state, detail).toBe('unavailable')
      expect(backend.configProblem, detail).toMatchObject({ reason: 'invalid-config', detail: expect.stringContaining(detail) })
      expect(await backend.check(), detail).toMatchObject({ status: 'unavailable', failure: 'invalid-config' })
      expect(await backend.download(), detail).toMatchObject({ status: 'unavailable', failure: 'invalid-config' })
      expect(source.calls, detail).toHaveLength(0)
    }
    // 缓存目录不是绝对路径时也不可用
    const relative = create({ cache: 'relative/cache' })
    expect(relative.backend.state).toBe('unavailable')
    expect(relative.backend.configProblem).toMatchObject({ reason: 'invalid-config', detail: expect.stringContaining('绝对路径') })
  })

  it('新版：清单和签名各请求一次，验签通过后有候选版本，此时还没有请求安装包', async () => {
    const next = await buildRelease(NEW_VERSION, { releaseNotes: '修复了若干问题' })
    const { backend, source, files } = create()
    expect(backend.state).toBe('idle')
    await prepare({ backend, source, files }, next)
    expect(backend.candidate).toEqual({ version: NEW_VERSION, releaseNotes: '修复了若干问题' })
    expect(backend.state).toBe('available')
    expect(backend.requests).toEqual([`${BASE_URL}latest.json`, `${BASE_URL}latest.json.sig`])
    expect(backend.transitions).toEqual(['idle', 'checking', 'available'])
    expect(installerRequests(source)).toBe(0)
    // 每个请求都不自动跟随跳转、不带凭据、不取缓存
    expect(source.calls.map((call) => [call.init.redirect, call.init.credentials, call.init.headers['cache-control']])).toEqual([['manual', 'omit', 'no-store'], ['manual', 'omit', 'no-store']])
    expect(source.calls.map((call) => call.init.headers.accept)).toEqual(['application/json', 'text/plain'])
  })

  it('同版和旧版：清单验签通过但没有候选版本，不请求安装包', async () => {
    for (const version of [CURRENT_VERSION, '1.10.1']) {
      const next = await buildRelease(version)
      const { backend, source } = create()
      source.serve(MANIFEST_PATH, () => ({ body: next.manifest }))
      source.serve(SIGNATURE_PATH, () => ({ body: next.signature }))
      expect(await backend.check(), version).toEqual({ status: 'current' })
      expect(backend.state, version).toBe('current')
      expect(backend.candidate, version).toBeUndefined()
      expect(await backend.download(), version).toMatchObject({ status: 'failed', failure: 'no-candidate' })
      expect(source.calls, version).toHaveLength(2)
      expect(installerRequests(source), version).toBe(0)
      expect(backend.transitions, version).toEqual(['idle', 'checking', 'current'])
    }
  })

  it('清单或签名不可信时不产生候选版本，不请求安装包：错密钥、缺签名、改动的签名或清单、别的架构或通道', async () => {
    const next = await buildRelease(NEW_VERSION)
    const wrongKey = await buildRelease(NEW_VERSION, { key: otherKey })
    const otherArch = await buildRelease(NEW_VERSION, { arch: 'ia32' })
    const otherChannel = await buildRelease(NEW_VERSION, { channel: 'test' })
    const tampered = Buffer.from(next.signature)
    tampered[10] = (tampered[10] ?? 0) ^ 0x01
    const cases = [
      { label: '错密钥', manifest: wrongKey.manifest, signature: wrongKey.signature, detail: 'invalid-signature' },
      { label: '缺签名', manifest: next.manifest, signature: Buffer.alloc(0), detail: 'signature-missing' },
      { label: '改动的签名', manifest: next.manifest, signature: tampered, detail: 'invalid-signature' },
      { label: '改动的清单', manifest: Buffer.from(next.manifest.toString('utf8').replace('"version": "1.10.3"', '"version": "9.9.9"')), signature: next.signature, detail: 'invalid-signature' },
      { label: '别的架构', manifest: otherArch.manifest, signature: otherArch.signature, detail: 'arch-mismatch' },
      { label: '别的通道', manifest: otherChannel.manifest, signature: otherChannel.signature, detail: 'channel-mismatch' },
    ]
    for (const item of cases) {
      const { backend, source } = create()
      source.serve(MANIFEST_PATH, () => ({ body: item.manifest }))
      source.serve(SIGNATURE_PATH, () => ({ body: item.signature }))
      expect(await backend.check(), item.label).toEqual({ status: 'failed', failure: 'untrusted-manifest', detail: item.detail })
      expect(backend.state, item.label).toBe('failed')
      expect(backend.candidate, item.label).toBeUndefined()
      expect(await backend.download(), item.label).toMatchObject({ failure: 'no-candidate' })
      expect(source.calls, item.label).toHaveLength(2)
      expect(installerRequests(source), item.label).toBe(0)
      expect(backend.transitions, item.label).toEqual(['idle', 'checking', 'failed'])
    }
  })

  it('清单和签名在读取过程中限制实际字节数：无长度头、长度头虚报、分块都拒绝，不请求安装包', async () => {
    const huge = Buffer.alloc(MAX_MANIFEST_BYTES + 5_000, 0x20)
    const streamed: Array<[string, Reply]> = [
      ['无长度头', { body: { bytes: huge, chunkSize: 1024 } }],
      ['长度头虚报', { body: { bytes: huge, chunkSize: 1024 }, headers: { 'content-length': '10' } }],
      ['分块响应', { body: { bytes: huge, chunkSize: 1024 }, headers: { 'transfer-encoding': 'chunked' } }],
    ]
    for (const [label, reply] of streamed) {
      const { backend, source } = create()
      source.serve(MANIFEST_PATH, () => reply)
      expect(await backend.check(), label).toMatchObject({ status: 'failed', failure: 'response-too-large' })
      // 读到上限就停：没有把整个响应读完
      expect(source.pulls, label).toBeGreaterThan(30)
      expect(source.pulls, label).toBeLessThan(45)
      expect(source.calls, label).toHaveLength(1)
      expect(installerRequests(source), label).toBe(0)
    }
    // 长度头已经超过上限：不读正文就拒绝
    const declared = create()
    declared.source.serve(MANIFEST_PATH, () => ({ body: Buffer.alloc(100), headers: { 'content-length': String(MAX_MANIFEST_BYTES + 1) } }))
    expect(await declared.backend.check()).toMatchObject({ status: 'failed', failure: 'response-too-large', detail: expect.stringContaining('长度头') })
    expect(declared.source.pulls).toBeLessThanOrEqual(1)
    expect(installerRequests(declared.source)).toBe(0)
    // 签名同样受限
    const next = await buildRelease(NEW_VERSION)
    const longSignature = create()
    longSignature.source.serve(MANIFEST_PATH, () => ({ body: next.manifest }))
    longSignature.source.serve(SIGNATURE_PATH, () => ({ body: { bytes: Buffer.alloc(MAX_SIGNATURE_BYTES + 1, 0x41), chunkSize: 16 } }))
    expect(await longSignature.backend.check()).toMatchObject({ status: 'failed', failure: 'response-too-large' })
    expect(installerRequests(longSignature.source)).toBe(0)
  })

  it('长度头与实际字节数不符即拒绝；透明解压时长度头是压缩后的大小，不参与比较', async () => {
    const next = await buildRelease(NEW_VERSION)
    const lying = create()
    lying.source.serve(MANIFEST_PATH, () => ({ body: next.manifest, headers: { 'content-length': '10' } }))
    expect(await lying.backend.check()).toEqual({ status: 'failed', failure: 'response-invalid', detail: expect.stringContaining('长度头 10 字节') })
    expect(lying.source.calls).toHaveLength(1)
    const broken = create()
    broken.source.serve(MANIFEST_PATH, () => ({ body: next.manifest, headers: { 'content-length': 'ten' } }))
    expect(await broken.backend.check()).toMatchObject({ failure: 'response-invalid' })
    const empty = create()
    empty.source.serve(MANIFEST_PATH, () => ({ status: 204 }))
    expect(await empty.backend.check()).toMatchObject({ failure: 'response-invalid' })
    const compressed = create()
    compressed.source.serve(MANIFEST_PATH, () => ({ body: next.manifest, headers: { 'content-length': '10', 'content-encoding': 'gzip' } }))
    compressed.source.serve(SIGNATURE_PATH, () => ({ body: next.signature }))
    expect((await compressed.backend.check()).status).toBe('available')
  })

  it('跳转只跟随到已批准的 HTTPS 源：HTTP 降级、别的源、带用户名密码、跳转过多、来源不明的响应都拒绝', async () => {
    const next = await buildRelease(NEW_VERSION)
    const cases: Array<[string, string, string]> = [
      ['HTTP 降级', 'http://updates.example.invalid/releases/latest.json', 'http://'],
      ['别的源', `${CDN}/releases/latest.json`, '未批准'],
      ['带用户名密码', 'https://user:pw@updates.example.invalid/releases/latest.json', '未批准'],
    ]
    for (const [label, location, detail] of cases) {
      const { backend, source } = create()
      source.serve(MANIFEST_PATH, () => ({ status: 302, headers: { location } }))
      expect(await backend.check(), label).toEqual({ status: 'failed', failure: 'unsafe-redirect', detail: expect.stringContaining(detail) })
      expect(source.calls, label).toHaveLength(1)
      expect(installerRequests(source), label).toBe(0)
    }
    // 同一个地址来回跳：最多跟随 3 次
    const looping = create()
    looping.source.serve(MANIFEST_PATH, () => ({ status: 302, headers: { location: '/loop/latest.json' } }))
    looping.source.serve('/loop/latest.json', () => ({ status: 302, headers: { location: 'latest.json' } }))
    expect(await looping.backend.check()).toMatchObject({ failure: 'unsafe-redirect', detail: expect.stringContaining('跳转超过 3 次') })
    expect(looping.source.calls.map((call) => call.url)).toEqual([
      `${BASE_URL}latest.json`, 'https://updates.example.invalid/loop/latest.json', 'https://updates.example.invalid/loop/latest.json', 'https://updates.example.invalid/loop/latest.json',
    ])
    // 没有目标地址，或 fetch 实现自己跟随了跳转
    const blind = create()
    blind.source.serve(MANIFEST_PATH, () => ({ status: 307 }))
    expect(await blind.backend.check()).toMatchObject({ failure: 'unsafe-redirect' })
    const followed = create()
    followed.source.serve(MANIFEST_PATH, () => ({ body: next.manifest, redirected: true }))
    expect(await followed.backend.check()).toMatchObject({ failure: 'unsafe-redirect' })
  })

  it('同源跳转可以跟随；批准的 CDN 源可以取清单、签名和安装包，每个请求都记下经过的地址', async () => {
    const next = await buildRelease(NEW_VERSION)
    const via = (name: string): Reply => ({ status: 302, headers: { location: `${CDN}/cdn/${name}` } })
    const { backend, source } = create({ config: trusted({ additionalOrigins: [CDN] }) })
    source.serve(MANIFEST_PATH, () => via('latest.json'))
    source.serve(SIGNATURE_PATH, () => via('latest.json.sig'))
    source.serve(`/releases/${next.fileName}`, () => via(next.fileName))
    source.serve('/cdn/latest.json', () => ({ body: next.manifest }))
    source.serve('/cdn/latest.json.sig', () => ({ body: next.signature }))
    source.serve(`/cdn/${next.fileName}`, () => ({ body: { bytes: next.bytes, chunkSize: CHUNK } }))
    expect((await backend.check()).status).toBe('available')
    expect(readyOf(await backend.download()).version).toBe(NEW_VERSION)
    expect(source.calls.map((call) => new URL(call.url).host)).toEqual([
      'updates.example.invalid', 'cdn.example.invalid', 'updates.example.invalid', 'cdn.example.invalid', 'updates.example.invalid', 'cdn.example.invalid',
    ])
    // 没有批准 CDN 时，同样的跳转在取清单时就被拒绝
    const strict = create({ cache: path.join(root, 'strict-cache') })
    strict.source.serve(MANIFEST_PATH, () => via('latest.json'))
    expect(await strict.backend.check()).toMatchObject({ failure: 'unsafe-redirect' })
    expect(strict.source.calls).toHaveLength(1)
  })

  it('更新源返回非成功状态、连接失败或超时都算取清单失败，不请求安装包', async () => {
    const next = await buildRelease(NEW_VERSION)
    // 签名文件没有登记答复：404
    const missing = create()
    missing.source.serve(MANIFEST_PATH, () => ({ body: next.manifest }))
    expect(await missing.backend.check()).toEqual({ status: 'failed', failure: 'http-status', detail: 'HTTP 404' })
    expect(missing.source.calls.map((call) => call.init.headers.accept)).toEqual(['application/json', 'text/plain'])
    const offline = create()
    // fetch 失败时，Node 把系统错误码放在 cause 里
    offline.source.serve(MANIFEST_PATH, () => ({
      error: new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }),
    }))
    expect(await offline.backend.check()).toMatchObject({ status: 'failed', failure: 'network', detail: 'ECONNREFUSED' })
    const slow = create({ io: { requestTimeoutMs: 40 } })
    slow.source.serve(MANIFEST_PATH, () => ({ hold: true }))
    expect(await slow.backend.check()).toMatchObject({ status: 'failed', failure: 'network', detail: expect.stringContaining('40 毫秒') })
    for (const harness of [missing, offline, slow]) {
      expect(harness.backend.state).toBe('failed')
      expect(harness.backend.candidate).toBeUndefined()
      expect(installerRequests(harness.source)).toBe(0)
    }
  })

  it('新版下载：流式写入本次独占的临时文件，核对大小、摘要和产品版本后改名，会话目录里只留最终文件', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source, files } = create()
    await prepare({ backend, source, files }, next)
    const progress: number[] = []
    const installer = readyOf(await backend.download((percent) => progress.push(percent)))
    expect(installer).toEqual({
      path: expect.stringMatching(/[\\/]session-[0-9a-f]{24}[\\/]MolDesign-1\.10\.3-x64\.exe$/), size: next.bytes.length,
      sha512: next.sha512, version: NEW_VERSION, productVersion: '1.10.3.0', launcherMachine: 'x64', verifiedAt: expect.any(Number),
    })
    // 文件在缓存根下本实例独占的会话目录里，名字保持清单规定的
    expect(path.basename(installer.path)).toBe(next.fileName)
    expect(path.dirname(installer.path)).toBe(backend.sessionDirectory)
    expect(path.dirname(backend.sessionDirectory!)).toBe(cacheDirectory)
    expect(backend.installer).toEqual(installer)
    expect(backend.state).toBe('ready')
    expect(backend.transitions).toEqual(['idle', 'checking', 'available', 'downloading', 'ready'])
    expect(readFileSync(installer.path).equals(next.bytes)).toBe(true)
    expect(cacheTree()).toEqual(readyTree(next.fileName))
    // 会话目录只建一次；临时文件名带随机串、独占创建，改名成最终文件；成功路径上没有删除
    expect(files.madeDirectories).toEqual([backend.sessionDirectory])
    expect(files.created).toHaveLength(1)
    expect(files.created[0]).toMatch(/[\\/]MolDesign-1\.10\.3-x64\.exe\.[0-9a-f]{18}\.download$/)
    expect(files.renamed).toEqual([[files.created[0], installer.path]])
    expect(files.removed).toEqual([])
    // 进度从 0 到 100 单调递增
    expect(progress.at(-1)).toBe(100)
    expect(progress.length).toBeGreaterThan(3)
    expect(progress).toEqual([...progress].sort((left, right) => left - right))
    expect(source.calls.at(-1)?.url).toBe(`${BASE_URL}${next.fileName}`)
    expect(source.calls.at(-1)?.init.headers.accept).toBe('application/octet-stream')
    expect(installerRequests(source)).toBe(1)
  })

  it('安装包的长度必须与清单一致：长度头超限不读正文就拒绝，实际字节超限或不足都不留文件', async () => {
    const next = await buildRelease(NEW_VERSION)
    const streamed = create()
    await prepare(streamed, next, () => ({ body: { bytes: Buffer.concat([next.bytes, Buffer.alloc(1)]), chunkSize: CHUNK } }))
    expect(await streamed.backend.download()).toEqual({ status: 'failed', failure: 'download-incomplete', detail: expect.stringContaining('超过清单') })
    expect(streamed.source.pulls).toBeLessThan(8)
    expect(streamed.files.removed).toEqual([streamed.files.created[0]])
    const declared = create()
    await prepare(declared, next, () => ({ body: { bytes: next.bytes, chunkSize: CHUNK }, headers: { 'content-length': String(next.bytes.length + 1) } }))
    expect(await declared.backend.download()).toEqual({ status: 'failed', failure: 'download-incomplete', detail: expect.stringContaining('长度头') })
    expect(declared.source.pulls).toBeLessThanOrEqual(1)
    const short = create()
    await prepare(short, next, () => ({ body: { bytes: next.bytes.subarray(0, next.bytes.length - 1), chunkSize: CHUNK } }))
    expect(await short.backend.download()).toEqual({ status: 'failed', failure: 'download-incomplete', detail: expect.stringContaining('实际 300002 字节') })
    for (const harness of [streamed, declared, short]) {
      expect(harness.backend.state).toBe('failed')
      expect(harness.backend.installer).toBeUndefined()
      expect(cacheTree()).toEqual([])
    }
  })

  it('传输中断不留下可安装的文件；重试重新下载完整的包，不沿用上次的临时文件', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source, files } = create()
    let broken = true
    await prepare({ backend, source, files }, next, () => {
      const plan: StreamPlan = broken ? { bytes: next.bytes, chunkSize: CHUNK, breakAfter: 1 } : { bytes: next.bytes, chunkSize: CHUNK }
      return { body: plan }
    })
    expect(await backend.download()).toEqual({ status: 'failed', failure: 'network', detail: 'ECONNRESET' })
    expect(cacheTree()).toEqual([])
    expect(files.removed).toEqual([files.created[0]])
    // 候选版本还在，可以重试
    expect(backend.state).toBe('failed')
    expect(backend.candidate?.version).toBe(NEW_VERSION)
    broken = false
    const installer = readyOf(await backend.download())
    expect(installer.sha512).toBe(next.sha512)
    expect(readFileSync(installer.path).equals(next.bytes)).toBe(true)
    expect(installerRequests(source)).toBe(2)
    // 第二次用的是新的临时文件
    expect(files.created).toHaveLength(2)
    expect(files.created[1]).not.toBe(files.created[0])
    expect(cacheTree()).toEqual(readyTree(next.fileName))
  })

  it('写缓存失败算 cache，本次的临时文件被清理', async () => {
    const next = await buildRelease(NEW_VERSION)
    let writes = 0
    const { backend, source, files } = create({
      decorate: (_file, handle) => ({
        ...handle,
        write: async (bytes: Uint8Array) => {
          writes += 1
          if (writes === 2) throw new Error('disk full')
          await handle.write(bytes)
        },
      }),
    })
    await prepare({ backend, source, files }, next)
    expect(await backend.download()).toEqual({ status: 'failed', failure: 'cache', detail: 'disk full' })
    expect(cacheTree()).toEqual([])
  })

  it('调用方取消下载时不留下文件，算 cancelled；开始前已取消则不发请求', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source, files } = create()
    await prepare({ backend, source, files }, next)
    const controller = new AbortController()
    const result = await backend.download((percent) => { if (percent >= 20) controller.abort() }, controller.signal)
    expect(result).toMatchObject({ status: 'failed', failure: 'cancelled' })
    expect(cacheTree()).toEqual([])
    expect(files.removed).toEqual([files.created[0]])
    const sent = source.calls.length
    expect(await backend.download(undefined, controller.signal)).toEqual({ status: 'failed', failure: 'cancelled', detail: '下载开始前已被取消' })
    expect(source.calls).toHaveLength(sent)
  })

  it('安装包传输停住超过时限按网络失败处理，临时文件被清理', async () => {
    const next = await buildRelease(NEW_VERSION)
    const gate = createGate()
    const { backend, source, files } = create({ io: { idleTimeoutMs: 40 } })
    await prepare({ backend, source, files }, next, () => ({ body: { bytes: next.bytes, chunkSize: CHUNK, gate: { after: 1, opened: gate.opened } } }))
    expect(await backend.download()).toEqual({ status: 'failed', failure: 'network', detail: expect.stringContaining('40 毫秒') })
    expect(cacheTree()).toEqual([])
    expect(files.removed).toEqual([files.created[0]])
  })

  it('摘要与清单不符、安装包不是 PE、产品版本与清单不符，都在标记就绪前拒绝，不改名、不留下文件', async () => {
    const next = await buildRelease(NEW_VERSION)
    const twin = Buffer.from(next.bytes)
    twin[0x2000] ^= 0xff
    const garbage = randomBytes(PACKAGE_SIZE)
    const wrongVersion = await buildRelease(NEW_VERSION, { internalVersion: CURRENT_VERSION })
    const cases: Array<[string, Release, Buffer, string]> = [
      ['摘要不符', next, twin, 'digest-mismatch'],
      ['不是 PE', await buildRelease(NEW_VERSION, { bytes: garbage }), garbage, 'not-executable'],
      ['产品版本不符', wrongVersion, wrongVersion.bytes, '1.10.2.0'],
    ]
    for (const [label, release, served, detail] of cases) {
      const harness = create()
      await prepare(harness, release, () => ({ body: { bytes: served, chunkSize: CHUNK } }))
      expect(await harness.backend.download(), label).toEqual({ status: 'failed', failure: 'verification', detail: expect.stringContaining(detail) })
      expect(harness.backend.installer, label).toBeUndefined()
      expect(harness.backend.state, label).toBe('failed')
      expect(cacheTree(), label).toEqual([])
      expect(harness.files.renamed, label).toEqual([])
    }
  })

  it('启动器自身的机器类型只作记录：x64 的包可以是 32 位启动器，应用架构以已验签清单和本地配置为准', async () => {
    const next = await buildRelease(NEW_VERSION, { bytes: samplePackage(NEW_VERSION, MACHINES.ia32) })
    const x64 = create()
    await prepare(x64, next)
    const installer = readyOf(await x64.backend.download())
    expect(installer.launcherMachine).toBe('x86')
    expect(installer.version).toBe(NEW_VERSION)
    const arm = await buildRelease(NEW_VERSION, { arch: 'arm64' })
    const arm64 = create({ config: trusted({ arch: 'arm64' }), cache: path.join(root, 'arm-cache') })
    await prepare(arm64, arm)
    expect(readyOf(await arm64.backend.download()).launcherMachine).toBe('arm64')
  })

  it('复验重新打开并读取就绪文件：同尺寸换包即失败并作废就绪，之后只能重新下载', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source } = create()
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    const identity = { path: installer.path, size: installer.size, sha512: installer.sha512, version: NEW_VERSION, productVersion: '1.10.3.0', launcherMachine: 'x64' as const }
    expect(await backend.verify(NEW_VERSION)).toMatchObject(identity)
    expect(backend.state).toBe('ready')
    // 换成大小相同、只有一个字节不同的包：版本资源没变，只有摘要能发现
    const twin = Buffer.from(next.bytes)
    twin[0x2000] ^= 0xff
    writeFileSync(installer.path, twin)
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'verification', detail: 'digest-mismatch' })
    expect(backend.state).toBe('failed')
    expect(backend.installer).toBeUndefined()
    expect(existsSync(installer.path)).toBe(false)
    // 重试：重新请求、重新下载，不沿用被换过的包。会话目录是新建的，文件名不变。
    const again = readyOf(await backend.download())
    expect(again).toMatchObject({ ...identity, path: expect.stringMatching(/[\\/]session-[0-9a-f]{24}[\\/]MolDesign-1\.10\.3-x64\.exe$/) })
    expect(path.dirname(again.path)).not.toBe(path.dirname(installer.path))
    expect(installerRequests(source)).toBe(2)
    expect(cacheTree()).toEqual(readyTree(next.fileName))
  })

  it('复验的版本与就绪的版本不一致时拒绝，但就绪状态保留；没有就绪包时不发请求直接拒绝', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source } = create()
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    await expect(backend.verify('1.10.4')).rejects.toMatchObject({ failure: 'verification', detail: expect.stringContaining('1.10.4') })
    expect(backend.state).toBe('ready')
    expect(existsSync(installer.path)).toBe(true)
    const fresh = create()
    await expect(fresh.backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'not-ready' })
    expect(fresh.source.calls).toHaveLength(0)
  })

  it('重启后不复原就绪：新实例不认缓存里的旧包，也不凭它复验，重新检查并下载', async () => {
    const next = await buildRelease(NEW_VERSION)
    const first = create()
    await prepare(first, next)
    const installer = readyOf(await first.backend.download())
    expect(existsSync(installer.path)).toBe(true)
    // 模拟重启：同一份配置、同一个缓存目录、新的实例。磁盘上的旧文件和旧偏好都不被当成就绪。
    const restarted = create()
    serveRelease(restarted.source, next)
    expect(restarted.backend.state).toBe('idle')
    expect(restarted.backend.installer).toBeUndefined()
    await expect(restarted.backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'not-ready' })
    expect(await restarted.backend.download()).toMatchObject({ status: 'failed', failure: 'no-candidate' })
    expect(restarted.source.calls).toHaveLength(0)
    expect(existsSync(installer.path)).toBe(true)
    expect((await restarted.backend.check()).status).toBe('available')
    const again = readyOf(await restarted.backend.download())
    // 新实例在自己的会话目录里另放一份：旧的那份没有被采用，也没有被删除
    expect(path.basename(again.path)).toBe(next.fileName)
    expect(path.dirname(again.path)).not.toBe(path.dirname(installer.path))
    expect(again.sha512).toBe(next.sha512)
    expect(readFileSync(installer.path).equals(next.bytes)).toBe(true)
    expect(installerRequests(restarted.source)).toBe(1)
    expect(cacheTree()).toEqual([...readyTree(next.fileName), ...readyTree(next.fileName)])
  })

  it('只清理本次产物：缓存里别人的文件和以前留下的临时文件不动，也不沿用', async () => {
    const next = await buildRelease(NEW_VERSION)
    mkdirSync(cacheDirectory, { recursive: true })
    writeFileSync(path.join(cacheDirectory, 'notes.txt'), 'keep')
    const stale = path.join(cacheDirectory, `${next.fileName}.deadbeefdeadbeefdead.download`)
    writeFileSync(stale, 'stale')
    // 缓存根下还有一个同名的旧包：不是本实例的，既不覆盖也不删除
    const outdated = path.join(cacheDirectory, next.fileName)
    writeFileSync(outdated, 'outdated')
    const { backend, source, files } = create()
    let broken = true
    await prepare({ backend, source, files }, next, () => {
      const plan: StreamPlan = broken ? { bytes: next.bytes, chunkSize: CHUNK, breakAfter: 1 } : { bytes: next.bytes, chunkSize: CHUNK }
      return { body: plan }
    })
    expect(failureOf(await backend.download())).toBe('network')
    broken = false
    const installer = readyOf(await backend.download())
    expect(installer.sha512).toBe(next.sha512)
    expect(readFileSync(installer.path).equals(next.bytes)).toBe(true)
    expect(readFileSync(outdated, 'utf8')).toBe('outdated')
    expect(readFileSync(path.join(cacheDirectory, 'notes.txt'), 'utf8')).toBe('keep')
    expect(readFileSync(stale, 'utf8')).toBe('stale')
    // 删除过的只有本次创建、没能完成的那一个临时文件
    expect(files.removed).toEqual([files.created[0]])
    // 本实例的包在自己的会话目录里；缓存根下原有的三个文件原样保留
    expect(cacheTree()).toEqual([next.fileName, `${next.fileName}.deadbeefdeadbeefdead.download`, 'notes.txt', ...readyTree(next.fileName)])
  })

  it('临时文件名已被占用时不动已有文件，换名重试；连续被占用算 cache', async () => {
    const next = await buildRelease(NEW_VERSION)
    const occupying = (remaining: { count: number }): { fileSystem: UpdateFileSystem; attempted: string[] } => {
      const attempted: string[] = []
      const base = recordingFileSystem(emptyLog())
      return {
        attempted,
        fileSystem: {
          ...base,
          createFile: async (file) => {
            attempted.push(file)
            if (remaining.count > 0) {
              remaining.count -= 1
              writeFileSync(file, 'not ours')
              throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
            }
            return base.createFile(file)
          },
        },
      }
    }
    const relative = (file: string): string => path.relative(cacheDirectory, file).split(path.sep).join('/')
    const twice = occupying({ count: 2 })
    const retried = create({ io: { fileSystem: twice.fileSystem } })
    await prepare(retried, next)
    expect(readyOf(await retried.backend.download()).sha512).toBe(next.sha512)
    expect(twice.attempted).toHaveLength(3)
    expect(new Set(twice.attempted).size).toBe(3)
    expect(twice.attempted.slice(0, 2).map((file) => readFileSync(file, 'utf8'))).toEqual(['not ours', 'not ours'])
    // 占着名字的两个文件和下载好的最终文件都在这个实例的会话目录里
    const firstSession = relative(path.dirname(twice.attempted[0]))
    expect(path.dirname(path.dirname(twice.attempted[0]))).toBe(cacheDirectory)
    expect(cacheTree()).toEqual([firstSession, ...twice.attempted.slice(0, 2).map(relative), `${firstSession}/${next.fileName}`].sort())

    const always = occupying({ count: Number.POSITIVE_INFINITY })
    const blocked = create({ io: { fileSystem: always.fileSystem } })
    await prepare(blocked, next)
    expect(await blocked.backend.download()).toMatchObject({ status: 'failed', failure: 'cache' })
    expect(always.attempted).toHaveLength(3)
    expect(always.attempted.map((file) => readFileSync(file, 'utf8'))).toEqual(['not ours', 'not ours', 'not ours'])
    // 第二个实例有自己的会话目录：里面只有占着名字的三个文件，上一段的东西没被碰
    const secondSession = relative(path.dirname(always.attempted[0]))
    expect(secondSession).not.toBe(firstSession)
    expect(cacheTree()).toEqual([
      firstSession, ...twice.attempted.slice(0, 2).map(relative), `${firstSession}/${next.fileName}`,
      secondSession, ...always.attempted.map(relative),
    ].sort())
  })

  it('再次 check 从头开始：本会话就绪的安装包被删除，回到可下载状态', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source } = create()
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    expect((await backend.check()).status).toBe('available')
    expect(backend.state).toBe('available')
    expect(backend.installer).toBeUndefined()
    expect(existsSync(installer.path)).toBe(false)
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'not-ready' })
    expect(installerRequests(source)).toBe(1)
  })

  it('同一时刻只做一个操作：下载进行中时 check 返回 busy、verify 和 discard 拒绝 busy，进行中的下载不受影响', async () => {
    const next = await buildRelease(NEW_VERSION)
    const gate = createGate()
    const { backend, source, files } = create()
    await prepare({ backend, source, files }, next, () => ({ body: { bytes: next.bytes, chunkSize: CHUNK, gate: { after: 1, opened: gate.opened } } }))
    let started!: () => void
    const firstChunk = new Promise<void>((resolve) => { started = resolve })
    const pending = backend.download(() => started())
    await firstChunk
    expect(backend.state).toBe('downloading')
    expect(await backend.check()).toEqual({ status: 'busy', failure: 'busy', detail: '已有一个更新操作在进行' })
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'busy' })
    await expect(backend.discard()).rejects.toMatchObject({ failure: 'busy' })
    expect(failureOf(await backend.download())).toBe('busy')
    expect(backend.state).toBe('downloading')
    // 被拒的 check 没有重新取清单
    expect(source.calls.filter((call) => call.url.endsWith('.json'))).toHaveLength(1)
    gate.open()
    const installer = readyOf(await pending)
    expect(installer.version).toBe(NEW_VERSION)
    expect(cacheTree()).toEqual(readyTree(next.fileName))
  })

  it('discard 删除本实例的就绪包并回到可下载状态，之后可以重新下载', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source } = create()
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    await backend.discard()
    expect(backend.state).toBe('available')
    expect(backend.installer).toBeUndefined()
    expect(existsSync(installer.path)).toBe(false)
    // 会话目录空了，一并删掉
    expect(backend.sessionDirectory).toBeUndefined()
    expect(cacheTree()).toEqual([])
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'not-ready' })
    // 重新下载会新建会话目录，文件名不变
    const again = readyOf(await backend.download())
    expect(path.basename(again.path)).toBe(next.fileName)
    expect(path.dirname(again.path)).not.toBe(path.dirname(installer.path))
    expect(installerRequests(source)).toBe(2)
  })

  it('默认文件系统：建目录、独占创建目录和文件、改名、删除文件和空目录', async () => {
    const nested = path.join(root, 'a', 'b')
    await defaultUpdateFileSystem.ensureDirectory(nested)
    await defaultUpdateFileSystem.ensureDirectory(nested)
    expect(statSync(nested).isDirectory()).toBe(true)
    // 独占建目录：同名目录已存在时拒绝，已有目录不动
    await expect(defaultUpdateFileSystem.createDirectory(nested)).rejects.toMatchObject({ code: 'EEXIST' })
    const session = path.join(nested, 'session')
    await defaultUpdateFileSystem.createDirectory(session)
    // 目录非空时不能删；空了才能删；不存在也算成功
    const inner = path.join(session, 'inner.exe')
    writeFileSync(inner, 'x')
    await expect(defaultUpdateFileSystem.removeDirectory(session)).rejects.toMatchObject({ code: 'ENOTEMPTY' })
    expect(existsSync(inner)).toBe(true)
    rmSync(inner)
    await defaultUpdateFileSystem.removeDirectory(session)
    expect(existsSync(session)).toBe(false)
    await defaultUpdateFileSystem.removeDirectory(session)
    const file = path.join(nested, 'one.download')
    const handle = await defaultUpdateFileSystem.createFile(file)
    await handle.write(Buffer.from('ours'))
    await handle.sync()
    await handle.close()
    // 同名文件已存在：拒绝，已有文件不动
    await expect(defaultUpdateFileSystem.createFile(file)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(file, 'utf8')).toBe('ours')
    // 文件的位置不能当目录
    await expect(defaultUpdateFileSystem.ensureDirectory(file)).rejects.toThrow()
    await defaultUpdateFileSystem.rename(file, path.join(nested, 'final.exe'))
    await defaultUpdateFileSystem.remove(path.join(nested, 'missing.exe'))
    expect(readdirSync(nested)).toEqual(['final.exe'])
  })

  // ---- 独立复核发现的竞态 ----

  it('迟到的取消：写盘、第一次复验、改名、最终复验这几个边界上才取消，也不发凭据、不留包，下一次下载能成功', async () => {
    const next = await buildRelease(NEW_VERSION)
    /** 在第 count 次读取产品版本之后取消：第一次是临时文件上的复验，第二次是最终位置上的复验。 */
    const abortAfterVersionRead = (count: number) => (controller: AbortController): CreateOptions => {
      let seen = 0
      return {
        io: {
          fileVersion: async (file) => {
            const version = await readWindowsFileVersion(file)
            seen += 1
            if (seen === count) controller.abort()
            return version
          },
        },
      }
    }
    const cases: Array<[string, (controller: AbortController) => CreateOptions]> = [
      ['写盘之后', (controller) => ({ decorate: (_file, handle) => ({ ...handle, sync: async () => { await handle.sync(); controller.abort() } }) })],
      ['第一次复验期间', abortAfterVersionRead(1)],
      ['改名时', (controller) => ({ io: { fileSystem: renameHook(() => controller.abort(), () => undefined) } })],
      ['改名之后', (controller) => ({ io: { fileSystem: renameHook(() => undefined, () => controller.abort()) } })],
      ['最终复验期间', abortAfterVersionRead(2)],
    ]
    for (const [label, make] of cases) {
      const controller = new AbortController()
      const { backend, source } = create(make(controller))
      await prepare({ backend, source, files: emptyLog() }, next)
      const result = await backend.download(undefined, controller.signal)
      expect(controller.signal.aborted, label).toBe(true)
      expect(result, label).toMatchObject({ status: 'failed', failure: 'cancelled' })
      expect(backend.state, label).toBe('failed')
      expect(backend.installer, label).toBeUndefined()
      expect(cacheTree(), label).toEqual([])
      // 再下载一次不带取消信号，能成功
      expect(readyOf(await backend.download()).sha512, label).toBe(next.sha512)
      expect(cacheTree(), label).toEqual(readyTree(next.fileName))
      // 五个场景共用缓存根：收尾清掉，免得影响下一个场景
      await backend.discard()
      expect(cacheTree(), label).toEqual([])
    }
  })

  it('请求记录只留源的地址和路径：跳转目标带的查询串不进记录', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source } = create({ config: trusted({ additionalOrigins: [CDN] }) })
    source.serve(MANIFEST_PATH, () => ({ status: 302, headers: { location: `${CDN}/cdn/latest.json?token=secret-token&sig=abc` } }))
    source.serve('/cdn/latest.json', () => ({ body: next.manifest }))
    source.serve(SIGNATURE_PATH, () => ({ body: next.signature }))
    expect((await backend.check()).status).toBe('available')
    expect(backend.requests).toEqual([`${BASE_URL}latest.json`, `${CDN}/cdn/latest.json`, `${BASE_URL}latest.json.sig`])
    expect(backend.requests.join(' ')).not.toContain('secret-token')
  })

  it('连接失败的原因只给错误类别，不回显可能带地址和凭据的原始信息', async () => {
    const offline = create()
    offline.source.serve(MANIFEST_PATH, () => ({
      error: Object.assign(new TypeError('fetch failed for https://user:pw@updates.example.invalid/releases/latest.json?token=secret-token'), {
        cause: Object.assign(new Error('connect ECONNREFUSED 1.2.3.4:443'), { code: 'ECONNREFUSED' }),
      }),
    }))
    const result = await offline.backend.check()
    expect(result).toMatchObject({ status: 'failed', failure: 'network', detail: 'ECONNREFUSED' })
    expect(JSON.stringify(result)).not.toContain('secret-token')
    expect(JSON.stringify(result)).not.toContain('user:pw')
    expect(offline.backend.detail).toBe('ECONNREFUSED')
  })

  it('同一个缓存根下的两个实例各持各的包：甲 discard 之后乙仍然就绪，文件还在', async () => {
    const next = await buildRelease(NEW_VERSION)
    const first = create()
    const second = create()
    await prepare(first, next)
    await prepare(second, next)
    const a = readyOf(await first.backend.download())
    const b = readyOf(await second.backend.download())
    // 文件名保持清单规定的名字；各自放在独占的会话目录里，不直接放在缓存根下
    expect([path.basename(a.path), path.basename(b.path)]).toEqual([next.fileName, next.fileName])
    expect(path.dirname(a.path)).not.toBe(path.dirname(b.path))
    expect(path.dirname(path.dirname(a.path))).toBe(cacheDirectory)
    expect(path.dirname(path.dirname(b.path))).toBe(cacheDirectory)
    expect(readFileSync(a.path).equals(next.bytes)).toBe(true)
    expect(readFileSync(b.path).equals(next.bytes)).toBe(true)
    await first.backend.discard()
    expect(existsSync(a.path)).toBe(false)
    expect(second.backend.state).toBe('ready')
    expect(await second.backend.verify(NEW_VERSION)).toMatchObject({ path: b.path, sha512: next.sha512 })
    expect(readFileSync(b.path).equals(next.bytes)).toBe(true)
    // 缓存根下只剩乙的会话目录
    expect(cacheTree()).toEqual(readyTree(next.fileName))
  })

  it('缓存根下同名的原有文件不被覆盖，也不被删除', async () => {
    const next = await buildRelease(NEW_VERSION)
    mkdirSync(cacheDirectory, { recursive: true })
    const existing = path.join(cacheDirectory, next.fileName)
    writeFileSync(existing, 'not ours')
    const { backend, source } = create()
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    expect(installer.path).not.toBe(existing)
    expect(readFileSync(existing, 'utf8')).toBe('not ours')
    await backend.discard()
    expect((await backend.check()).status).toBe('available')
    expect(readyOf(await backend.download()).sha512).toBe(next.sha512)
    expect(readFileSync(existing, 'utf8')).toBe('not ours')
  })

  it('discard 全程与其他操作互斥：清理挂起时 check 和 download 得到 busy，放行后才算完成，占用随之释放', async () => {
    const next = await buildRelease(NEW_VERSION)
    const gate = createGate()
    const entered = createGate()
    const recorder = recordingFileSystem(emptyLog())
    let removals = 0
    const fileSystem: UpdateFileSystem = {
      ...recorder,
      remove: async (file) => {
        removals += 1
        // 只有第一次删除（discard 的那次）挂起，之后的删除照常，免得用例卡住。
        if (removals === 1) {
          entered.open()
          await gate.opened
        }
        await recorder.remove(file)
      },
    }
    const { backend, source } = create({ io: { fileSystem } })
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    const discarding = backend.discard()
    await entered.opened
    expect(await backend.check()).toEqual({ status: 'busy', failure: 'busy', detail: '已有一个更新操作在进行' })
    expect(await backend.download()).toMatchObject({ status: 'busy', failure: 'busy' })
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'busy' })
    await expect(backend.discard()).rejects.toMatchObject({ failure: 'busy' })
    // 清理完成之前，状态和文件都保持原样
    expect(backend.state).toBe('ready')
    expect(existsSync(installer.path)).toBe(true)
    gate.open()
    await discarding
    expect(backend.state).toBe('available')
    expect(existsSync(installer.path)).toBe(false)
    expect(cacheTree()).toEqual([])
    // 占用已经释放：可以重新检查和下载
    expect((await backend.check()).status).toBe('available')
    expect(readyOf(await backend.download()).sha512).toBe(next.sha512)
  })

  it('discard 删除失败时拒绝并释放占用，就绪状态和文件都保留', async () => {
    const next = await buildRelease(NEW_VERSION)
    const recorder = recordingFileSystem(emptyLog())
    let fail = true
    const fileSystem: UpdateFileSystem = {
      ...recorder,
      remove: async (file) => {
        if (fail) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
        await recorder.remove(file)
      },
    }
    const { backend, source } = create({ io: { fileSystem } })
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    await expect(backend.discard()).rejects.toMatchObject({ failure: 'cache' })
    expect(backend.state).toBe('ready')
    expect(existsSync(installer.path)).toBe(true)
    // 占用已经释放
    expect(await backend.verify(NEW_VERSION)).toMatchObject({ path: installer.path })
    fail = false
    await backend.discard()
    expect(backend.state).toBe('available')
    expect(existsSync(installer.path)).toBe(false)
  })

  it('check 清理上一次就绪的包时同样互斥：删除挂起时其他操作得到 busy，删除失败时拒绝 cache，就绪状态和文件都保留', async () => {
    const next = await buildRelease(NEW_VERSION)
    const gate = createGate()
    const entered = createGate()
    const recorder = recordingFileSystem(emptyLog())
    let fail = true
    let removals = 0
    const fileSystem: UpdateFileSystem = {
      ...recorder,
      remove: async (file) => {
        removals += 1
        // 只有第一次删除（check 的那次）挂起，之后的删除照常，免得用例卡住。
        if (removals === 1) {
          entered.open()
          await gate.opened
        }
        if (fail) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
        await recorder.remove(file)
      },
    }
    const { backend, source } = create({ io: { fileSystem } })
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    const pullsBefore = source.pulls
    const checking = backend.check()
    await entered.opened
    expect(await backend.check()).toEqual({ status: 'busy', failure: 'busy', detail: '已有一个更新操作在进行' })
    expect(await backend.download()).toMatchObject({ status: 'busy', failure: 'busy' })
    await expect(backend.verify(NEW_VERSION)).rejects.toMatchObject({ failure: 'busy' })
    await expect(backend.discard()).rejects.toMatchObject({ failure: 'busy' })
    gate.open()
    // 删除失败：check 拒绝 cache，一次请求都没发；上一次的就绪包原样保留，仍然可以复验
    await expect(checking).rejects.toMatchObject({ failure: 'cache' })
    expect(source.pulls).toBe(pullsBefore)
    expect(backend.state).toBe('ready')
    expect(backend.installer?.path).toBe(installer.path)
    expect(existsSync(installer.path)).toBe(true)
    expect(await backend.verify(NEW_VERSION)).toMatchObject({ path: installer.path })
    // 占用已经释放：再 check 成功，旧包删掉后重新下载
    fail = false
    expect((await backend.check()).status).toBe('available')
    expect(existsSync(installer.path)).toBe(false)
    expect(readyOf(await backend.download()).sha512).toBe(next.sha512)
  })

  it('复验失败的清理同样互斥：删除挂起时不接受新的下载', async () => {
    const next = await buildRelease(NEW_VERSION)
    const gate = createGate()
    const entered = createGate()
    const recorder = recordingFileSystem(emptyLog())
    const fileSystem: UpdateFileSystem = {
      ...recorder,
      remove: async (file) => {
        entered.open()
        await gate.opened
        await recorder.remove(file)
      },
    }
    const { backend, source } = create({ io: { fileSystem } })
    await prepare({ backend, source, files: emptyLog() }, next)
    const installer = readyOf(await backend.download())
    const twin = Buffer.from(next.bytes)
    twin[0x2000] ^= 0xff
    writeFileSync(installer.path, twin)
    const verifying = backend.verify(NEW_VERSION)
    await entered.opened
    expect(await backend.download()).toMatchObject({ status: 'busy' })
    expect(await backend.check()).toMatchObject({ status: 'busy' })
    gate.open()
    await expect(verifying).rejects.toMatchObject({ failure: 'verification' })
    expect(backend.state).toBe('failed')
    expect(existsSync(installer.path)).toBe(false)
  })

  it('安装前的最后一步：在独占状态下重新复验，把同一个文件交给调用方，期间其他操作都被拒绝', async () => {
    const next = await buildRelease(NEW_VERSION)
    const { backend, source, files } = create()
    await prepare({ backend, source, files }, next)
    const installer = readyOf(await backend.download())
    // 调用方（01D-2 在这里启动安装程序）挂起期间，从外面发起的操作都被拒绝
    const gate = createGate()
    const entered = createGate()
    const pending = backend.withReadyInstaller(NEW_VERSION, async (handed) => {
      // 交给调用方的就是复验过的那个文件
      expect(handed.path).toBe(installer.path)
      expect(readFileSync(handed.path).equals(next.bytes)).toBe(true)
      entered.open()
      await gate.opened
      expect(existsSync(handed.path)).toBe(true)
      return 'launched'
    })
    await entered.opened
    expect(await backend.check()).toMatchObject({ status: 'busy' })
    expect(await backend.download()).toMatchObject({ status: 'busy' })
    await expect(backend.discard()).rejects.toMatchObject({ failure: 'busy' })
    await expect(backend.withReadyInstaller(NEW_VERSION, async () => undefined)).rejects.toMatchObject({ failure: 'busy' })
    expect(existsSync(installer.path)).toBe(true)
    gate.open()
    expect(await pending).toBe('launched')
    expect(backend.state).toBe('ready')
    expect(existsSync(installer.path)).toBe(true)
    // 调用方出错：原样抛出，就绪保留
    await expect(backend.withReadyInstaller(NEW_VERSION, async () => { throw new Error('launch failed') })).rejects.toThrow('launch failed')
    expect(backend.state).toBe('ready')
    expect(existsSync(installer.path)).toBe(true)
    // 版本不符、没有就绪包时拒绝
    await expect(backend.withReadyInstaller('1.10.4', async () => undefined)).rejects.toMatchObject({ failure: 'verification' })
    await backend.discard()
    await expect(backend.withReadyInstaller(NEW_VERSION, async () => undefined)).rejects.toMatchObject({ failure: 'not-ready' })
  })
})
