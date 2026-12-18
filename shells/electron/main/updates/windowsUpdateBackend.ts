import { randomBytes } from 'node:crypto'
import { mkdir, open, rename, rm, rmdir, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  MAX_MANIFEST_BYTES,
  MAX_SIGNATURE_BYTES,
  UPDATE_CHANNELS,
  UPDATE_PRODUCT,
  WINDOWS_ARCHITECTURES,
  isPublicKeyBase64,
  isStableVersion,
  updateManifestFileName,
  updateSignatureFileName,
  type UpdateChannel,
  type WindowsArchitecture,
} from '../../../../shared/updateManifestFormat.mjs'
import { UpdateFileError, UpdateManifestError, VerifiedUpdate, resolveUpdateFileUrl, type UpdateExpectation } from './updateManifest'
import { WindowsFileVersionError, productVersionMatches, readWindowsFileVersion, type PeMachine, type WindowsFileVersion } from './windowsFileVersion'

/**
 * Windows 更新后端（B7-01D-1）：取清单并验签、下载到受控缓存、复验。不启动安装程序，那一步在 01D-2。
 *
 * 信任来源只有主进程传入的可信配置：产品、当前版本、架构、通道、预置公钥和更新源基址。更新源、清单、
 * 跳转目标和渲染层都不能指定公钥、下载地址或缓存路径。没有可信配置或配置不合法时后端不可用，一次请求都不发。
 *
 * 状态随一次更新的过程变化，failure 是进入 failed 的原因：
 *
 *   unavailable            没有可信配置，或配置不合法
 *   idle → checking ─┬─ current    清单已验签，但版本不比当前版本高
 *                    └─ failed     清单或签名不可信，或者取清单失败
 *   available → downloading ─┬─ ready    安装包已下载，大小、SHA-512 和产品版本都已核对
 *                             └─ failed   下载、校验失败或被取消
 *
 * - 清单与签名分别限制实际读取的字节数（含无长度头、长度头虚报、分块响应）；跳转只跟随到已批准的 HTTPS 源。
 * - 只有已验签且比当前版本新的清单才会产生安装包请求；地址由 resolveUpdateFileUrl 生成。
 * - 安装包流式写入本实例独占的会话目录（缓存根下新建的目录）里本次独占创建的临时文件，文件名保持清单
 *   规定的名字。每个实例只清理自己会话目录里的文件；别的实例的包和缓存根下同名的原有文件不覆盖、不删除。
 * - 超长、中断、校验失败都不留下可安装的文件。取消的保护持续到发布就绪之前：写盘、第一次复验、改名、
 *   最终复验每个异步边界之后都再看一眼，已取消就不发凭据并删除本次的包。
 * - 就绪状态只存在于内存里：重启后不复原，也不信任旧缓存；重试一律重新下载。
 * - 同一时刻只做一个操作，check 和 discard 的清理也在其内，其余请求得到 busy。清理失败时拒绝 cache，
 *   上一次的就绪状态和文件都保留。
 * - verify 重新打开就绪文件完整读一遍，并绑定同一份已验签的清单；文件被换（哪怕大小相同）或版本不符即失败。
 *   安装前用 withReadyInstaller：在独占状态下最后复验一次，再把同一个文件交给调用方。
 * - 请求记录只留源的地址和路径，失败原因只给错误类别，带凭据的查询串和原始错误信息不进日志。
 */

/** 主进程持有的可信配置；任何一项都不来自更新源、清单或渲染层。 */
export interface UpdateTrustedConfig {
  readonly product: string
  readonly currentVersion: string
  readonly arch: WindowsArchitecture
  readonly channel: UpdateChannel
  /** 预置的 Ed25519 公钥：32 字节原始公钥的 base64。 */
  readonly publicKey: string
  /** 更新源基址：纯 HTTPS 地址，没有用户名、密码、查询串和片段，以 / 结尾。 */
  readonly baseUrl: string
  /** 跳转时允许到达的其他 HTTPS 源，如 CDN；每项只写协议、主机和端口。 */
  readonly additionalOrigins?: readonly string[]
}

interface ResolvedConfig {
  readonly baseUrl: URL
  readonly approvedOrigins: ReadonlySet<string>
  readonly expectation: UpdateExpectation
}

export type UpdateConfigProblem = 'not-configured' | 'invalid-config'

export type UpdateConfigResolution =
  | { readonly ok: true; readonly config: ResolvedConfig }
  | { readonly ok: false; readonly reason: UpdateConfigProblem; readonly detail: string }

/** 网络接口：全局 fetch 和 Electron 的 net.fetch 都可以用 updateFetchResponse 适配进来，单测用离线响应。 */
export type UpdateFetch = (url: URL, init: UpdateRequestInit) => Promise<UpdateFetchResponse>

/** 发出的每个请求都带这几项：不自动跟随跳转，不带凭据，可被中止。TLS 校验保持 fetch 实现的默认值。 */
export interface UpdateRequestInit {
  readonly redirect: 'manual'
  readonly credentials: 'omit'
  readonly signal: AbortSignal
  readonly headers: Readonly<Record<string, string>>
}

export interface UpdateFetchResponse {
  readonly status: number
  /** 响应的地址；fetch 实现没有给出时是空串。 */
  readonly url: string
  /** fetch 实现自己跟随过跳转时为 true。 */
  readonly redirected: boolean
  readonly body: ReadableStream<Uint8Array> | null
  getHeader(name: string): string | null
}

/** 文件系统接口；默认实现直接操作磁盘，单测用替身观察或制造失败。 */
export interface UpdateFileSystem {
  /** 确保缓存根目录存在。不是目录或无法创建时抛错。 */
  ensureDirectory(directory: string): Promise<void>
  /** 独占创建一个新目录；同名目录已存在时抛 code 为 EEXIST 的错误，不动已有目录。 */
  createDirectory(directory: string): Promise<void>
  /** 独占创建并打开一个新文件；同名文件已存在时抛 code 为 EEXIST 的错误，不动已有文件。 */
  createFile(file: string): Promise<UpdateWriteHandle>
  rename(from: string, to: string): Promise<void>
  /** 删除文件；文件不存在时视为成功。 */
  remove(file: string): Promise<void>
  /** 删除空目录；目录不存在时视为成功，目录非空时抛 code 为 ENOTEMPTY 的错误。 */
  removeDirectory(directory: string): Promise<void>
}

export interface UpdateWriteHandle {
  write(bytes: Uint8Array): Promise<void>
  sync(): Promise<void>
  close(): Promise<void>
}

export type UpdateFailure =
  | 'not-configured'
  | 'invalid-config'
  | 'busy'
  | 'cancelled'
  | 'network'
  | 'http-status'
  | 'unsafe-redirect'
  | 'response-too-large'
  | 'response-invalid'
  | 'untrusted-manifest'
  | 'cache'
  | 'no-candidate'
  | 'download-incomplete'
  | 'verification'
  | 'not-ready'
  | 'internal'

export class UpdateBackendError extends Error {
  readonly failure: UpdateFailure
  readonly detail: string | undefined

  constructor(failure: UpdateFailure, detail?: string) {
    super(`Windows 更新失败（${failure}）${detail ? `：${detail}` : ''}`)
    this.name = 'UpdateBackendError'
    this.failure = failure
    this.detail = detail
  }
}

export type UpdateBackendState =
  | 'unavailable'
  | 'idle'
  | 'checking'
  | 'current'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'failed'

export interface UpdateCandidate {
  readonly version: string
  readonly releaseNotes?: string
}

/** 就绪的安装包；path 是本实例会话目录里按清单文件名放的绝对路径。 */
export interface VerifiedInstaller {
  readonly path: string
  readonly size: number
  readonly sha512: string
  /** 已验签清单里的版本。 */
  readonly version: string
  /** 安装包版本资源里的产品版本。 */
  readonly productVersion: string
  /** 安装包启动器自身的机器类型，只作记录，不代表目标应用的架构。 */
  readonly launcherMachine: PeMachine
  readonly verifiedAt: number
}

interface OperationFailure {
  readonly status: 'unavailable' | 'failed' | 'busy'
  readonly failure: UpdateFailure
  readonly detail: string | undefined
}

export type UpdateCheckResult = ({ readonly status: 'available' } & UpdateCandidate) | { readonly status: 'current' } | OperationFailure
export type UpdateDownloadResult = { readonly status: 'ready'; readonly installer: VerifiedInstaller } | OperationFailure

export type UpdateProgress = (percent: number) => void

export interface UpdateIoOptions {
  fetch?: UpdateFetch
  fileSystem?: UpdateFileSystem
  /** 读取文件的产品版本；默认是 windowsFileVersion 的只读解析，单测用它观察或制造失败。 */
  fileVersion?: (file: string) => Promise<WindowsFileVersion>
  /** 清单和签名两个请求合计的总时限。 */
  requestTimeoutMs?: number
  /** 安装包下载时相邻两个数据块之间最长等待。 */
  idleTimeoutMs?: number
}

interface BackendData {
  state: UpdateBackendState
  failure?: UpdateFailure
  detail?: string
  update?: VerifiedUpdate
  installer?: VerifiedInstaller
}

interface StagedFile {
  readonly path: string
  readonly handle: UpdateWriteHandle
  renamed: boolean
}

const MAX_REDIRECTS = 3
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
const MAX_CONFIG_TEXT = 2048
const MAX_ADDITIONAL_ORIGINS = 8
const REQUEST_TIMEOUT_MS = 15_000
const IDLE_TIMEOUT_MS = 30_000
const NAME_ATTEMPTS = 3
const TEMPORARY_SUFFIX = '.download'

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 200)

const isArchitecture = (value: unknown): value is WindowsArchitecture => WINDOWS_ARCHITECTURES.includes(value as WindowsArchitecture)
const isChannel = (value: unknown): value is UpdateChannel => UPDATE_CHANNELS.includes(value as UpdateChannel)

/** 纯 HTTPS 地址：没有用户名、密码、查询串和片段。 */
function plainHttpsUrl(text: unknown): URL | undefined {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_CONFIG_TEXT) return undefined
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url : undefined
  } catch {
    return undefined
  }
}

/** 核对可信配置；任何一项不对都返回 invalid-config，后端因此不可用，不发请求。 */
export function resolveUpdateTrustedConfig(input: unknown): UpdateConfigResolution {
  if (typeof input !== 'object' || input === null) return { ok: false, reason: 'not-configured', detail: '没有更新配置' }
  const source = input as Record<string, unknown>
  const invalid = (detail: string): UpdateConfigResolution => ({ ok: false, reason: 'invalid-config', detail })
  if (source.product !== UPDATE_PRODUCT) return invalid(`产品须为 ${UPDATE_PRODUCT}`)
  if (!isStableVersion(source.currentVersion)) return invalid('当前版本不是稳定版版本号')
  if (!isArchitecture(source.arch)) return invalid('不支持的 Windows 架构')
  if (!isChannel(source.channel)) return invalid('不支持的更新通道')
  if (!isPublicKeyBase64(source.publicKey)) return invalid('预置公钥不是 32 字节原始 Ed25519 公钥的 base64')
  const baseUrl = plainHttpsUrl(source.baseUrl)
  if (!baseUrl) return invalid('更新源基址须是不带用户名、密码、查询串和片段的 HTTPS 地址')
  if (!baseUrl.pathname.endsWith('/')) return invalid('更新源基址须以 / 结尾')
  const additional = source.additionalOrigins ?? []
  if (!Array.isArray(additional) || additional.length > MAX_ADDITIONAL_ORIGINS) {
    return invalid(`additionalOrigins 须是不超过 ${MAX_ADDITIONAL_ORIGINS} 项的数组`)
  }
  const approvedOrigins = new Set([baseUrl.origin])
  for (const entry of additional) {
    const origin = plainHttpsUrl(entry)
    // 每项只写源：路径只能是 /，免得把某个路径当成源。
    if (!origin || origin.pathname !== '/') return invalid('additionalOrigins 的每一项须是不带路径的 HTTPS 源')
    approvedOrigins.add(origin.origin)
  }
  const expectation: UpdateExpectation = Object.freeze({
    publicKey: source.publicKey,
    product: UPDATE_PRODUCT,
    channel: source.channel,
    arch: source.arch,
    currentVersion: source.currentVersion,
  })
  return { ok: true, config: Object.freeze({ baseUrl, approvedOrigins, expectation }) }
}

/** 把标准 Response 交给后端。全局 fetch 和 Electron 的 net.fetch 返回的都是这种对象。 */
export function updateFetchResponse(response: Response): UpdateFetchResponse {
  return {
    status: response.status,
    url: response.url,
    redirected: response.redirected,
    body: response.body,
    getHeader: (name) => response.headers.get(name),
  }
}

export const defaultUpdateFetch: UpdateFetch = (url, init) => globalThis.fetch(url, init).then(updateFetchResponse)

/** 默认的文件系统实现。 */
export const defaultUpdateFileSystem: UpdateFileSystem = Object.freeze<UpdateFileSystem>({
  ensureDirectory: async (directory) => {
    await mkdir(directory, { recursive: true })
    if (!(await stat(directory)).isDirectory()) throw new Error(`缓存根目录不是目录：${directory}`)
  },
  createDirectory: (directory) => mkdir(directory),
  createFile: async (file) => {
    const handle = await open(file, 'wx')
    return { write: (bytes) => handle.writeFile(bytes), sync: () => handle.sync(), close: () => handle.close() }
  },
  rename: (from, to) => rename(from, to),
  remove: (file) => rm(file, { force: true }),
  removeDirectory: async (directory) => {
    try {
      await rmdir(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  },
})

const candidateOf = (update: VerifiedUpdate): UpdateCandidate => (
  Object.freeze({ version: update.version, ...(update.releaseNotes === undefined ? {} : { releaseNotes: update.releaseNotes }) })
)

const cacheError = (error: unknown): UpdateBackendError => (
  error instanceof UpdateBackendError ? error : new UpdateBackendError('cache', describe(error))
)

/** 缓存目录和文件操作的失败统一成 cache。 */
async function cache<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    throw cacheError(error)
  }
}

/** 把失败统一成 UpdateBackendError。01C 的拒绝、文件复验和文件版本读取的拒绝各有归属；signal 已中止时沿用中止的原因。 */
function failureOf(error: unknown, signal?: AbortSignal): UpdateBackendError {
  if (error instanceof UpdateBackendError) return error
  if (error instanceof UpdateManifestError) return new UpdateBackendError('untrusted-manifest', error.reason)
  if (error instanceof UpdateFileError || error instanceof WindowsFileVersionError) {
    return new UpdateBackendError('verification', error.reason)
  }
  if (signal?.aborted) {
    return signal.reason instanceof UpdateBackendError ? signal.reason : new UpdateBackendError('cancelled', '调用方取消了下载')
  }
  return new UpdateBackendError('internal', describe(error))
}

/** fetch 抛错时的归因：请求是被中止的就用中止的原因，其余算网络失败。 */
function networkFailure(error: unknown, signal: AbortSignal): UpdateBackendError {
  if (error instanceof UpdateBackendError) return error
  if (signal.aborted) return failureOf(signal.reason, signal)
  return new UpdateBackendError('network', networkDetail(error))
}

/**
 * 网络失败的原因只取错误类别：Node 的错误码（fetch 失败时在 cause 里），或 Chromium 的 net::ERR_ 一类。
 * 不回显原始的错误信息，里面可能带着完整的地址和凭据。
 */
function networkDetail(error: unknown): string {
  const record = typeof error === 'object' && error !== null ? error as { code?: unknown; cause?: unknown; name?: unknown; message?: unknown } : {}
  const cause = typeof record.cause === 'object' && record.cause !== null ? record.cause as { code?: unknown } : {}
  if (typeof record.code === 'string') return record.code
  if (typeof cause.code === 'string') return cause.code
  const token = typeof record.message === 'string' ? /^(net::[A-Z0-9_]+|[A-Z][A-Z0-9_]{3,})\b/.exec(record.message) : null
  return token ? token[1] : typeof record.name === 'string' ? record.name : 'network'
}

/**
 * 取消的保护持续到发布就绪之前：每个异步边界之后都再看一眼。调用方的信号和本次请求的信号都查，
 * 不依赖两者之间转发的存活时间。
 */
function assertActive(...signals: Array<AbortSignal | undefined>): void {
  for (const signal of signals) {
    if (signal?.aborted) throw failureOf(signal.reason, signal)
  }
}

async function release(response: UpdateFetchResponse): Promise<void> {
  await response.body?.cancel().catch(() => undefined)
}

/** 长度头存在时必须是字节数，且不超过 limit；超过的在读正文之前就拒绝。 */
function declaredLength(response: UpdateFetchResponse, limit: number, excess: UpdateFailure): number | undefined {
  const header = response.getHeader('content-length')
  if (header === null || header.trim() === '') return undefined
  if (!/^\d{1,16}$/.test(header.trim())) throw new UpdateBackendError('response-invalid', '长度头不是字节数')
  const declared = Number(header)
  if (declared > limit) {
    void release(response)
    throw new UpdateBackendError(excess, `长度头 ${declared} 字节，超过 ${limit} 字节`)
  }
  return declared
}

/** 读出整个正文；读取过程中实际字节一旦超过 limit 就停止。 */
async function readLimited(response: UpdateFetchResponse, limit: number): Promise<Buffer> {
  const declared = declaredLength(response, limit, 'response-too-large')
  if (!response.body) throw new UpdateBackendError('response-invalid', '响应没有正文')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) throw new UpdateBackendError('response-too-large', `超过 ${limit} 字节`)
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined)
    throw error
  }
  // 长度头与实际不符即拒绝。透明解压时长度头是压缩后的大小，不参与比较。
  if (declared !== undefined && declared !== total && !response.getHeader('content-encoding')) {
    throw new UpdateBackendError('response-invalid', `长度头 ${declared} 字节，实际 ${total} 字节`)
  }
  return Buffer.concat(chunks, total)
}

export class WindowsUpdateBackend {
  private readonly config: ResolvedConfig | undefined
  private readonly problem: { readonly reason: UpdateConfigProblem; readonly detail: string } | undefined
  private readonly fetcher: UpdateFetch
  private readonly files: UpdateFileSystem
  private readonly requestTimeoutMs: number
  private readonly idleTimeoutMs: number
  private readonly cacheDirectory: string
  /** 本实例独占的会话目录（缓存根下新建的目录）；还没建或已经删掉时为 undefined。 */
  private session: string | undefined
  private readonly fileVersion: (file: string) => Promise<WindowsFileVersion>
  private data: BackendData
  private operation: Promise<unknown> | undefined
  private readonly requestLog: string[] = []
  private readonly transitionLog: UpdateBackendState[] = []

  constructor(config: unknown, cacheDirectory: string, io: UpdateIoOptions = {}) {
    const resolution = resolveUpdateTrustedConfig(config)
    if (!resolution.ok) this.problem = { reason: resolution.reason, detail: resolution.detail }
    else if (!path.isAbsolute(cacheDirectory)) this.problem = { reason: 'invalid-config', detail: '缓存目录须是绝对路径' }
    else this.config = resolution.config
    this.fetcher = io.fetch ?? defaultUpdateFetch
    this.files = io.fileSystem ?? defaultUpdateFileSystem
    this.fileVersion = io.fileVersion ?? readWindowsFileVersion
    this.requestTimeoutMs = io.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.idleTimeoutMs = io.idleTimeoutMs ?? IDLE_TIMEOUT_MS
    this.cacheDirectory = path.resolve(cacheDirectory)
    this.data = { state: this.config ? 'idle' : 'unavailable' }
    // 轨迹从初始状态记起。
    this.transitionLog.push(this.data.state)
  }

  get state(): UpdateBackendState { return this.data.state }
  get failure(): UpdateFailure | undefined { return this.data.failure }
  get detail(): string | undefined { return this.data.detail }
  get configProblem(): { readonly reason: UpdateConfigProblem; readonly detail: string } | undefined { return this.problem }
  /** 已验签的候选版本；没有或已作废时为 undefined。 */
  get candidate(): UpdateCandidate | undefined {
    const { update } = this.data
    return update ? candidateOf(update) : undefined
  }
  /** 就绪的安装包；只有状态是 ready 时才有，verify 失败或 discard 之后为 undefined。 */
  get installer(): VerifiedInstaller | undefined { return this.data.state === 'ready' ? this.data.installer : undefined }
  /** 本实例独占的会话目录；还没建或已经删掉时为 undefined。 */
  get sessionDirectory(): string | undefined { return this.session }
  /** 发出的每个请求，只记源的地址和路径，不含查询串和片段；跳转的每一跳各记一条。 */
  get requests(): readonly string[] { return this.requestLog }
  /** 状态的轨迹，从初始状态记起。 */
  get transitions(): readonly UpdateBackendState[] { return this.transitionLog }

  private unavailable(): OperationFailure {
    return { status: 'unavailable', failure: this.problem?.reason ?? 'not-configured', detail: this.problem?.detail }
  }

  private enter(state: UpdateBackendState, failure?: UpdateFailure, detail?: string): void {
    this.data = { ...this.data, state, failure, detail }
    if (this.transitionLog.at(-1) !== state) this.transitionLog.push(state)
  }

  /** 同一时刻只做一个操作；已有操作在进行时返回 undefined，由调用方决定怎么答复。 */
  private exclusive<T>(action: () => Promise<T>): Promise<T> | undefined {
    if (this.operation) return undefined
    const operation = Promise.resolve().then(action).finally(() => { this.operation = undefined })
    this.operation = operation
    return operation
  }

  /**
   * 清掉候选版本；本实例下载并就绪的安装包一并删除。先删文件再清记录：删除失败时抛 cache，
   * 上一次的就绪状态和文件都原样保留。
   */
  private async reset(): Promise<void> {
    const { installer } = this.data
    if (installer) await this.removeInstaller(installer.path)
    this.data = { ...this.data, update: undefined, installer: undefined }
  }

  /**
   * 取清单并验签。没有更高的版本、清单不可信或取不到时都不产生候选版本，也就不会请求安装包。
   * 每次 check 都从头开始：先删掉本实例上一次就绪的包，清理期间的其他操作得到 busy；删除失败时
   * 拒绝 cache，不发请求，上一次的就绪状态和文件都保留。
   */
  check(): Promise<UpdateCheckResult> {
    const { config } = this
    if (!config) return Promise.resolve(this.unavailable())
    return this.exclusive(async (): Promise<UpdateCheckResult> => {
      await this.reset()
      this.enter('checking')
      try {
        const update = await this.fetchManifest(config)
        if (!update.isNewer) {
          this.enter('current')
          return { status: 'current' }
        }
        this.data = { ...this.data, update }
        this.enter('available')
        return { status: 'available', ...candidateOf(update) }
      } catch (error) {
        const failure = failureOf(error)
        this.enter('failed', failure.failure, failure.detail)
        return { status: 'failed', failure: failure.failure, detail: failure.detail }
      }
    }) ?? Promise.resolve({ status: 'busy', failure: 'busy', detail: '已有一个更新操作在进行' })
  }

  private async fetchManifest(config: ResolvedConfig): Promise<VerifiedUpdate> {
    const controller = new AbortController()
    const timer = this.arm(this.requestTimeoutMs, controller)
    try {
      const { channel } = config.expectation
      const manifest = await readLimited(
        await this.send(config, new URL(updateManifestFileName(channel), config.baseUrl), 'application/json', controller.signal),
        MAX_MANIFEST_BYTES)
      const signature = await readLimited(
        await this.send(config, new URL(updateSignatureFileName(channel), config.baseUrl), 'text/plain', controller.signal),
        MAX_SIGNATURE_BYTES)
      return VerifiedUpdate.verify({ manifest, signature }, config.expectation)
    } finally {
      clearTimeout(timer)
    }
  }

  /** 请求的时限；到时中止请求。 */
  private arm(ms: number, controller: AbortController): ReturnType<typeof setTimeout> {
    return setTimeout(() => controller.abort(new UpdateBackendError('network', `${ms} 毫秒内没有完成`)), ms)
  }

  /** 调用方取消时一并中止本次请求；返回的函数用来撤掉转发。 */
  private relay(from: AbortSignal | undefined, to: AbortController): () => void {
    if (!from) return () => undefined
    const forward = (): void => to.abort(from.reason)
    if (from.aborted) forward()
    else from.addEventListener('abort', forward, { once: true })
    return () => from.removeEventListener('abort', forward)
  }

  /** 发出请求并处理跳转：最多 MAX_REDIRECTS 跳，目标须是已批准的 HTTPS 源。 */
  private async send(config: ResolvedConfig, url: URL, accept: string, signal: AbortSignal): Promise<UpdateFetchResponse> {
    let current = url
    for (let hop = 0; ; hop += 1) {
      // 只记源的地址和路径：跳转目标可能带着有凭据的查询串，不进日志。
      this.requestLog.push(`${current.origin}${current.pathname}`)
      let response: UpdateFetchResponse
      try {
        response = await this.fetcher(current, {
          redirect: 'manual', credentials: 'omit', signal,
          headers: { accept, 'cache-control': 'no-store' },
        })
      } catch (error) {
        throw networkFailure(error, signal)
      }
      // fetch 实现自己跟随了跳转，或给出的地址与请求不符：不知道它去过哪里，不采用这次响应。
      if (response.redirected || (response.url !== '' && response.url !== current.href)) {
        await release(response)
        throw new UpdateBackendError('unsafe-redirect', '响应不是来自请求的地址')
      }
      if (!REDIRECT_STATUSES.has(response.status)) {
        if (response.status < 200 || response.status >= 300) {
          await release(response)
          throw new UpdateBackendError('http-status', `HTTP ${response.status}`)
        }
        return response
      }
      await release(response)
      if (hop >= MAX_REDIRECTS) throw new UpdateBackendError('unsafe-redirect', `跳转超过 ${MAX_REDIRECTS} 次`)
      const location = response.getHeader('location')
      if (!location) throw new UpdateBackendError('unsafe-redirect', '跳转没有目标地址')
      let next: URL
      try {
        next = new URL(location, current)
      } catch {
        throw new UpdateBackendError('unsafe-redirect', '跳转目标不是合法地址')
      }
      // 只跟随到已批准的 HTTPS 源：HTTP 降级、带用户名密码的地址和别的源都拒绝。
      if (next.protocol !== 'https:' || next.username || next.password || !config.approvedOrigins.has(next.origin)) {
        throw new UpdateBackendError('unsafe-redirect', `跳向未批准的地址：${next.protocol}//${next.host}`)
      }
      current = next
    }
  }

  /**
   * 下载已验签的候选版本。只有本实例 check 过、清单比当前版本新时才有候选；重试一律重新下载，
   * 不沿用上一次留下的临时文件或旧包。
   */
  download(onProgress?: UpdateProgress, signal?: AbortSignal): Promise<UpdateDownloadResult> {
    const { config } = this
    if (!config) return Promise.resolve(this.unavailable())
    const busy: UpdateDownloadResult = { status: 'busy', failure: 'busy', detail: '已有一个更新操作在进行' }
    if (this.operation) return Promise.resolve(busy)
    if (signal?.aborted) return Promise.resolve({ status: 'failed', failure: 'cancelled', detail: '下载开始前已被取消' })
    const { update, state, installer } = this.data
    if (state === 'ready' && installer) return Promise.resolve({ status: 'ready', installer })
    if (!update || (state !== 'available' && state !== 'failed')) {
      return Promise.resolve({ status: 'failed', failure: 'no-candidate', detail: '没有已验签的候选版本，先 check' })
    }
    return this.exclusive(async (): Promise<UpdateDownloadResult> => {
      this.enter('downloading')
      try {
        const receipt = await this.stage(config, update, onProgress, signal)
        // 发布就绪之前的最后一眼。取消保护到发布为止，所以这里取消也要把刚放好的包删掉。
        if (signal?.aborted) {
          await this.removeInstaller(receipt.path).catch(() => undefined)
          throw failureOf(signal.reason, signal)
        }
        this.data = { ...this.data, installer: receipt }
        this.enter('ready')
        return { status: 'ready', installer: receipt }
      } catch (error) {
        const failure = failureOf(error, signal)
        this.enter('failed', failure.failure, failure.detail)
        return { status: 'failed', failure: failure.failure, detail: failure.detail }
      }
    }) ?? Promise.resolve(busy)
  }

  /**
   * 流式下载到本实例会话目录里本次独占的临时文件，核对通过后改名到最终位置，再重新打开读一遍。
   * 写盘、第一次复验、改名、最终复验每个异步边界之后都确认没有取消；已取消就删除本次的包并抛出。
   */
  private async stage(
    config: ResolvedConfig, update: VerifiedUpdate, onProgress: UpdateProgress | undefined, signal: AbortSignal | undefined,
  ): Promise<VerifiedInstaller> {
    const directory = await this.ensureSession()
    const finalPath = path.join(directory, update.fileName)
    // 独占创建成功之后，这个临时文件才归本次下载所有；清理时只删它。没建成时会话目录还是空的，收回它。
    const temporary = await this.createTemporary(directory, update.fileName).catch(async (error: unknown) => {
      await this.releaseSession()
      throw error
    })
    const controller = new AbortController()
    const stopRelay = this.relay(signal, controller)
    let idle: ReturnType<typeof setTimeout> | undefined
    const touch = (): void => {
      clearTimeout(idle)
      idle = setTimeout(() => controller.abort(new UpdateBackendError('network', `${this.idleTimeoutMs} 毫秒没有收到数据`)), this.idleTimeoutMs)
    }
    let published = false
    try {
      touch()
      try {
        const response = await this.send(config, resolveUpdateFileUrl(config.baseUrl, update), 'application/octet-stream', controller.signal)
        declaredLength(response, update.fileSize, 'download-incomplete')
        await this.copy(response, temporary.handle, update.fileSize, onProgress, controller.signal, touch)
        await cache(() => temporary.handle.sync())
      } finally {
        clearTimeout(idle)
        stopRelay()
      }
      // 写盘之后
      assertActive(controller.signal, signal)
      await cache(() => temporary.handle.close())
      await this.inspect(update, temporary.path)
      // 第一次复验之后
      assertActive(controller.signal, signal)
      await cache(() => this.files.rename(temporary.path, finalPath))
      temporary.renamed = true
      // 改名之后
      assertActive(controller.signal, signal)
      // 改名之后在最终位置重新打开读一遍，通过才算就绪。
      const receipt = await this.inspect(update, finalPath)
      // 最终复验之后
      assertActive(controller.signal, signal)
      published = true
      return receipt
    } catch (error) {
      // 改名之后失败（复验不过或取消）：最终位置的文件是本次下载放上去的，一并删除。
      if (temporary.renamed) await this.files.remove(finalPath).catch(() => undefined)
      throw error
    } finally {
      await temporary.handle.close().catch(() => undefined)
      if (!temporary.renamed) await this.files.remove(temporary.path).catch(() => undefined)
      // 没有发布就绪时会话目录已经空了，删掉它。
      if (!published) await this.releaseSession()
    }
  }

  /** 本实例独占的会话目录：在缓存根下独占创建，别的实例进不来。 */
  private async ensureSession(): Promise<string> {
    if (this.session) return this.session
    return cache(async () => {
      await this.files.ensureDirectory(this.cacheDirectory)
      let occupied: unknown
      for (let attempt = 0; attempt < NAME_ATTEMPTS; attempt += 1) {
        const target = path.join(this.cacheDirectory, `session-${randomBytes(12).toString('hex')}`)
        try {
          await this.files.createDirectory(target)
          this.session = target
          return target
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          occupied = error
        }
      }
      throw occupied instanceof Error ? occupied : new Error('会话目录名连续被占用')
    })
  }

  /** 删除本实例的就绪包，再把空了的会话目录删掉；删除失败时抛 cache，会话目录保留。 */
  private async removeInstaller(file: string): Promise<void> {
    await cache(() => this.files.remove(file))
    await this.releaseSession()
  }

  /** 会话目录空了就删掉，之后的下载会新建一个；还有文件或删不掉时保留。 */
  private async releaseSession(): Promise<void> {
    if (!this.session) return
    try {
      await this.files.removeDirectory(this.session)
      this.session = undefined
    } catch {
      // 目录非空或删不掉：留着，下一次下载接着用它。
    }
  }

  /** 在会话目录里独占创建本次下载的临时文件；同名文件已存在时不动它，换一个名字。 */
  private async createTemporary(directory: string, fileName: string): Promise<StagedFile> {
    return cache(async () => {
      let occupied: unknown
      for (let attempt = 0; attempt < NAME_ATTEMPTS; attempt += 1) {
        const target = path.join(directory, `${fileName}.${randomBytes(9).toString('hex')}${TEMPORARY_SUFFIX}`)
        try {
          return { path: target, handle: await this.files.createFile(target), renamed: false }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          occupied = error
        }
      }
      throw occupied instanceof Error ? occupied : new Error('临时文件名连续被占用')
    })
  }

  /** 一块一块写入临时文件；写入的字节数超过清单大小即停止，不足也在结尾拒绝。 */
  private async copy(
    response: UpdateFetchResponse, target: UpdateWriteHandle, size: number, onProgress: UpdateProgress | undefined,
    signal: AbortSignal, touch: () => void,
  ): Promise<void> {
    if (!response.body) throw new UpdateBackendError('download-incomplete', '响应没有正文')
    const reader = response.body.getReader()
    const report = (next: number): void => {
      // 进度只用于提示，回调出错不影响下载。
      try { onProgress?.(next) } catch { /* 忽略 */ }
    }
    let written = 0
    let percent = -1
    try {
      for (;;) {
        if (signal.aborted) throw failureOf(signal.reason, signal)
        touch()
        const { done, value } = await reader.read()
        if (done) break
        if (!(value instanceof Uint8Array)) throw new UpdateBackendError('response-invalid', '数据块不是字节')
        written += value.byteLength
        if (written > size) throw new UpdateBackendError('download-incomplete', `超过清单的 ${size} 字节`)
        await cache(() => target.write(value))
        const next = Math.min(100, Math.floor((written / size) * 100))
        if (next !== percent) {
          percent = next
          report(next)
        }
      }
      // 读完之后再看一眼：最后一块写完到流结束之间也可能取消。
      assertActive(signal)
    } catch (error) {
      await reader.cancel(error).catch(() => undefined)
      throw networkFailure(error, signal)
    }
    if (written !== size) throw new UpdateBackendError('download-incomplete', `实际 ${written} 字节，清单 ${size} 字节`)
    report(100)
  }

  /** 重新打开文件完整读一遍：大小和 SHA-512 绑定已验签的清单，产品版本绑定清单版本。 */
  private async inspect(update: VerifiedUpdate, file: string): Promise<VerifiedInstaller> {
    const verified = await update.verifyFile(file)
    const version = await this.fileVersion(file)
    if (!productVersionMatches(version, update.version)) {
      throw new UpdateBackendError('verification', `安装包的产品版本是 ${version.productVersion}，清单是 ${update.version}`)
    }
    return Object.freeze({
      path: verified.path,
      size: verified.size,
      sha512: verified.sha512,
      version: update.version,
      productVersion: version.productVersion,
      launcherMachine: version.machine,
      verifiedAt: verified.verifiedAt,
    })
  }

  /**
   * 安装前的最后一步。01D-2 在 use 里启动安装程序，本方法自己不启动任何程序。在独占状态下重新打开就绪
   * 文件完整复验，通过后立刻把同一个文件交给 use。从复验到 use 返回，本实例的其他操作都得到 busy，
   * 所以交给 use 的就是复验过的那一个文件，中途不会被 discard、check 或下一次下载删除或替换。
   * version 与就绪的版本不一致时拒绝。复验不过：删除文件、就绪状态作废并抛 UpdateBackendError。
   * use 自己抛出的错误原样抛出，就绪状态保留。
   */
  withReadyInstaller<T>(version: string, use: (installer: VerifiedInstaller) => Promise<T>): Promise<T> {
    if (this.operation) return Promise.reject(new UpdateBackendError('busy', '已有一个更新操作在进行'))
    const { update, installer, state } = this.data
    if (!update || !installer || state !== 'ready') {
      return Promise.reject(new UpdateBackendError('not-ready', '本实例没有已就绪的安装包'))
    }
    if (version !== update.version) {
      return Promise.reject(new UpdateBackendError('verification', `要复验的是 ${version}，已就绪的是 ${update.version}`))
    }
    return this.exclusive(() => this.reinspect(update, installer, use))
      ?? Promise.reject(new UpdateBackendError('busy', '已有一个更新操作在进行'))
  }

  /** 在独占状态下复验就绪的包，通过后把凭据交给 followUp。复验不过就删除文件并作废就绪。 */
  private async reinspect<T>(
    update: VerifiedUpdate, installer: VerifiedInstaller, followUp: (receipt: VerifiedInstaller) => Promise<T>,
  ): Promise<T> {
    let verified = false
    try {
      const receipt = await this.inspect(update, installer.path)
      verified = true
      this.data = { ...this.data, installer: receipt }
      return await followUp(receipt)
    } catch (error) {
      // followUp 自己的错误原样抛出，就绪状态保留。
      if (verified) throw error
      // 复验不过：文件不再可用，删除它，就绪状态作废。
      await this.removeInstaller(installer.path).catch(() => undefined)
      this.data = { ...this.data, installer: undefined }
      const failure = failureOf(error)
      this.enter('failed', failure.failure, failure.detail)
      throw failure
    }
  }

  /**
   * 复验就绪的安装包：重新打开、完整读取，绑定同一份已验签的清单。文件被换（哪怕大小相同）或产品版本
   * 不符时抛 UpdateBackendError，就绪状态随之作废，之后只能重新下载；version 与就绪的版本不一致也拒绝。
   */
  verify(version: string): Promise<VerifiedInstaller> {
    return this.withReadyInstaller(version, async (receipt) => receipt)
  }

  /**
   * 不再需要就绪的安装包时调用：删除本实例会话目录里的包，回到可下载状态。清理全程与其他操作互斥：
   * 进行中时其余请求得到 busy，已有别的操作在进行时本方法也拒绝 busy。删除失败时拒绝 cache，
   * 就绪状态和文件都保留。两种结果下占用都会释放。
   */
  discard(): Promise<void> {
    const busy = (): Promise<void> => Promise.reject(new UpdateBackendError('busy', '已有一个更新操作在进行'))
    if (this.operation) return busy()
    return this.exclusive(async () => {
      const { installer, update } = this.data
      if (installer) await this.removeInstaller(installer.path)
      this.data = { ...this.data, installer: undefined }
      this.enter(update ? 'available' : 'idle')
    }) ?? busy()
  }
}
