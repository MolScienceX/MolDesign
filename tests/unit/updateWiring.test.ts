import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { Net } from 'electron'
import { defaultUpdatePreferences } from '../../shared/softwareUpdates'
import { adaptWindowsUpdateBackend } from '../../shells/electron/main/updates/updateBackendAdapter'
import { createElectronUpdateFetch } from '../../shells/electron/main/updates/electronUpdateFetch'
import { clearStaleUpdateSessions, createUpdateStorage, readUpdatePreferences, type KeyValueStore } from '../../shells/electron/main/updates/updateLocalStorage'
import { UpdateAttemptError, type ReadyInstaller } from '../../shells/electron/main/updates/updateController'
import { UpdateBackendError, type UpdateFailure, type WindowsUpdateBackend } from '../../shells/electron/main/updates/windowsUpdateBackend'

/** 安装程序从不在这里启动。 */
const never = async () => undefined

const INSTALLER = Object.freeze({
  path: 'C:\\Users\\someone\\AppData\\Roaming\\MolDesign\\update-cache\\session-0123456789abcdef01234567\\MolDesign-1.10.3-x64.exe',
  size: 300003, sha512: 'a'.repeat(128), version: '1.10.3', productVersion: '1.10.3.0', launcherMachine: 'x64' as const, verifiedAt: 1,
})

const FAILURES: UpdateFailure[] = [
  'not-configured', 'invalid-config', 'busy', 'cancelled', 'network', 'http-status', 'unsafe-redirect', 'response-too-large', 'response-invalid',
  'untrusted-manifest', 'cache', 'no-candidate', 'download-incomplete', 'verification', 'not-ready', 'internal',
]

/** R4 后端的替身：只保留控制器会用到的几个返回值。 */
function fakeBackend() {
  const raw = {
    check: vi.fn<() => Promise<unknown>>(async () => ({ status: 'available', version: '1.10.3', releaseNotes: '修正了若干问题' })),
    download: vi.fn<(onProgress: (percent: number) => void) => Promise<unknown>>(async () => ({ status: 'ready', installer: INSTALLER })),
    verify: vi.fn<() => Promise<unknown>>(async () => INSTALLER),
    withReadyInstaller: vi.fn<(version: string, use: (installer: typeof INSTALLER) => Promise<unknown>) => Promise<unknown>>(async (_version, use) => use(INSTALLER)),
  }
  return { backend: raw as unknown as WindowsUpdateBackend, raw }
}

describe('update backend adapter', () => {
  it.each(FAILURES)('turns the backend failure %s into an enum for the status, without the detail text', async (failure) => {
    const { backend, raw } = fakeBackend()
    raw.check.mockRejectedValueOnce(new UpdateBackendError(failure, 'C:\\Users\\someone\\cache https://host/?token=secret'))
    let caught: unknown
    await adaptWindowsUpdateBackend(backend, never).check().catch((error: unknown) => { caught = error })
    expect(caught).toBeInstanceOf(UpdateAttemptError)
    // 后端正忙是单独的环节，控制器据此保留就绪状态；其余都算取清单失败
    expect(caught).toMatchObject({ failure: failure === 'busy' ? 'busy' : 'check', reason: failure })
    expect(String((caught as Error).message)).not.toMatch(/someone|token/)
  })

  it('gives the candidate to the controller, and undefined when there is nothing newer', async () => {
    const { backend, raw } = fakeBackend()
    const adapted = adaptWindowsUpdateBackend(backend, never)
    expect(await adapted.check()).toEqual({ version: '1.10.3', releaseNotes: '修正了若干问题' })
    raw.check.mockResolvedValueOnce({ status: 'current' })
    expect(await adapted.check()).toBeUndefined()
    raw.check.mockResolvedValueOnce({ status: 'available', version: '1.10.4' })
    expect(await adapted.check()).toEqual({ version: '1.10.4' })
    raw.check.mockResolvedValueOnce({ status: 'busy', failure: 'busy', detail: '已有一个更新操作在进行' })
    await expect(adapted.check()).rejects.toMatchObject({ failure: 'check', reason: 'busy' })
    raw.check.mockResolvedValueOnce({ status: 'unavailable', failure: 'invalid-config', detail: '更新源基址须…' })
    await expect(adapted.check()).rejects.toMatchObject({ failure: 'check', reason: 'invalid-config' })
  })

  it('downloads with progress and resolves only when the package is ready', async () => {
    const { backend, raw } = fakeBackend()
    const adapted = adaptWindowsUpdateBackend(backend, never)
    const progress: number[] = []
    await adapted.download((percent) => progress.push(percent))
    expect(progress).toEqual([])
    raw.download.mockImplementationOnce(async (report) => { report(10); report(90); return { status: 'ready', installer: INSTALLER } })
    await adapted.download((percent) => progress.push(percent))
    expect(progress).toEqual([10, 90])
    raw.download.mockResolvedValueOnce({ status: 'failed', failure: 'download-incomplete', detail: '实际 5 字节' })
    await expect(adapted.download(() => undefined)).rejects.toMatchObject({ failure: 'download', reason: 'download-incomplete' })
  })

  it('reports a failed verification after download as a download failure', async () => {
    const { backend, raw } = fakeBackend()
    const adapted = adaptWindowsUpdateBackend(backend, never)
    raw.verify.mockRejectedValueOnce(new UpdateBackendError('verification', 'digest-mismatch'))
    await expect(adapted.verify('1.10.3')).rejects.toMatchObject({ failure: 'download', reason: 'verification' })
    raw.verify.mockRejectedValueOnce(new Error('disk'))
    await expect(adapted.verify('1.10.3')).rejects.toMatchObject({ failure: 'download', reason: 'internal' })
  })

  it('hands use only the version and path of the file that was verified, and launches that same object', async () => {
    const { backend } = fakeBackend()
    const launch = vi.fn<(installer: ReadyInstaller) => Promise<void>>(async () => undefined)
    const adapted = adaptWindowsUpdateBackend(backend, launch)
    const seen: ReadyInstaller[] = []
    await adapted.withReadyInstaller('1.10.3', async (installer) => { seen.push(installer); await launch(installer) })
    expect(seen).toEqual([{ version: '1.10.3', path: INSTALLER.path }])
    expect(Object.keys(seen[0]).sort()).toEqual(['path', 'version'])
    expect(launch).toHaveBeenCalledExactlyOnceWith(seen[0])
  })

  it('reports verification and busy from the final step, and lets an error from use pass through unchanged', async () => {
    const { backend, raw } = fakeBackend()
    const adapted = adaptWindowsUpdateBackend(backend, never)
    raw.withReadyInstaller.mockRejectedValueOnce(new UpdateBackendError('verification', 'digest-mismatch'))
    await expect(adapted.withReadyInstaller('1.10.3', async () => undefined)).rejects.toMatchObject({ failure: 'install', reason: 'verification' })
    raw.withReadyInstaller.mockRejectedValueOnce(new UpdateBackendError('busy', '已有一个更新操作在进行'))
    await expect(adapted.withReadyInstaller('1.10.3', async () => undefined)).rejects.toMatchObject({ failure: 'busy', reason: 'busy' })
    const own = new UpdateAttemptError('busy', 'save-cancelled')
    await expect(adapted.withReadyInstaller('1.10.3', async () => { throw own })).rejects.toBe(own)
  })
})

describe('update preferences in local storage', () => {
  it('keeps the two preferences that still exist and drops the old install-on-quit flag', () => {
    expect(readUpdatePreferences({ autoCheck: false, backgroundDownload: true })).toEqual({ autoCheck: false, backgroundDownload: true })
    expect(readUpdatePreferences({ autoCheck: true, backgroundDownload: true, installOnQuit: true })).toEqual({ autoCheck: true, backgroundDownload: true })
    expect(readUpdatePreferences({ installOnQuit: true })).toEqual({ ...defaultUpdatePreferences })
    expect(readUpdatePreferences({ autoCheck: 'yes', backgroundDownload: null })).toEqual({ ...defaultUpdatePreferences })
    expect(readUpdatePreferences(undefined)).toEqual({ ...defaultUpdatePreferences })
    expect(readUpdatePreferences('yes')).toEqual({ ...defaultUpdatePreferences })
    expect(readUpdatePreferences([true])).toEqual({ ...defaultUpdatePreferences })
  })

  it('writes back only the two preferences, so a stored legacy flag disappears on the next save', () => {
    const values: Record<string, unknown> = { preferences: { autoCheck: true, backgroundDownload: true, installOnQuit: true } }
    const store: KeyValueStore = {
      get: (key) => values[key],
      set: (key, value) => { values[key] = value },
      delete: (key) => { delete values[key] },
    }
    const storage = createUpdateStorage(store)
    expect(storage.preferences).toEqual({ autoCheck: true, backgroundDownload: true })
    storage.savePreferences({ autoCheck: false, backgroundDownload: false })
    expect(values.preferences).toEqual({ autoCheck: false, backgroundDownload: false })
    expect(storage.pendingVersion).toBeUndefined()
    storage.savePendingVersion('1.10.3')
    expect(values.pendingVersion).toBe('1.10.3')
    storage.savePendingVersion(undefined)
    expect('pendingVersion' in values).toBe(false)
    expect(storage.lastAutomaticCheck()).toBe(0)
    storage.recordAutomaticCheck(1234)
    expect(createUpdateStorage(store).lastAutomaticCheck()).toBe(1234)
  })

  it('restores only a well-formed pending version', () => {
    const read = (pendingVersion: unknown) => createUpdateStorage({ get: (key) => (key === 'pendingVersion' ? pendingVersion : undefined), set: () => undefined, delete: () => undefined }).pendingVersion
    expect(read('1.10.3')).toBe('1.10.3')
    for (const junk of ['1.10.3-beta', 'latest', '../1.10.3', 3, null, undefined, '1.10.3\n']) expect(read(junk)).toBeUndefined()
  })
})

describe('stale update sessions', () => {
  let root: string
  const touch = async (relative: string) => {
    const file = path.join(root, relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, 'left behind')
  }

  it('removes session directories of earlier runs and nothing else', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'moldesign-update-sessions-'))
    try {
      await touch('session-0123456789abcdef01234567/MolDesign-1.10.3-x64.exe')
      await touch('session-ffffffffffffffffffffffff/MolDesign-1.10.3-x64.exe.0123456789abcdef01.download')
      await touch('session-abcdefabcdefabcdefabcdef/keep-me')
      await touch('downloads/session-0123456789abcdef01234567/other')
      await touch('old-preferences.json')
      await touch('session-short/x')
      await touch('session-0123456789abcdef0123456ZZ/x')
      await writeFile(path.join(root, 'session-000000000000000000000000'), 'a file, not a directory')
      await expect(clearStaleUpdateSessions(root)).resolves.toEqual({ removed: 3 })
      expect((await readFile(path.join(root, 'old-preferences.json'), 'utf8'))).toBe('left behind')
      expect((await readFile(path.join(root, 'session-short/x'), 'utf8'))).toBe('left behind')
      expect((await readFile(path.join(root, 'session-0123456789abcdef0123456ZZ/x'), 'utf8'))).toBe('left behind')
      expect((await readFile(path.join(root, 'session-000000000000000000000000'), 'utf8'))).toBe('a file, not a directory')
      await expect(readFile(path.join(root, 'downloads/session-0123456789abcdef01234567/other'), 'utf8')).resolves.toBe('left behind')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('does not follow a link that is named like a session, and tolerates a missing cache root', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'moldesign-update-sessions-'))
    const outside = await mkdtemp(path.join(os.tmpdir(), 'moldesign-update-sessions-'))
    try {
      await touch('session-0123456789abcdef01234567/inside')
      await writeFile(path.join(outside, 'precious.txt'), 'do not delete')
      await symlink(outside, path.join(root, 'session-abcdefabcdefabcdefabcdef'), process.platform === 'win32' ? 'junction' : 'dir')
      expect(await clearStaleUpdateSessions(root)).toEqual({ removed: 2 })
      await expect(readFile(path.join(outside, 'precious.txt'), 'utf8')).resolves.toBe('do not delete')
      await expect(readFile(path.join(root, 'session-0123456789abcdef01234567/inside'), 'utf8')).rejects.toThrow()
      await expect(clearStaleUpdateSessions(path.join(root, 'never-created'))).resolves.toEqual({ removed: 0 })
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })
})

/** Electron net.request 的替身：只实现适配器用到的事件。 */
function fakeNet() {
  const requests: FakeRequest[] = []
  class FakeResponse extends EventEmitter {
    statusCode = 200
    headers: Record<string, string | string[]> = {}
  }
  class FakeRequest extends EventEmitter {
    options: Record<string, unknown>
    headers: Record<string, string> = {}
    ended = 0
    aborted = 0
    response = new FakeResponse()
    constructor(options: Record<string, unknown>) { super(); this.options = options; requests.push(this) }
    setHeader(name: string, value: string) { this.headers[name] = value }
    end() { this.ended += 1; this.emit('finish'); this.emit('close') }
    abort() { this.aborted += 1; queueMicrotask(() => this.emit('abort')) }
    /** 服务端的回答。end 为假时正文还没完，留给调用方去取消。 */
    reply(status: number, headers: Record<string, string | string[]> = {}, chunks: string[] = ['ok'], end = true) {
      this.response.statusCode = status
      this.response.headers = headers
      this.emit('response', this.response)
      for (const chunk of chunks) this.response.emit('data', Buffer.from(chunk))
      if (end) this.response.emit('end')
    }
    redirect(statusCode: number, location: string) {
      this.emit('redirect', statusCode, 'GET', new URL(location, String(this.options.url)).href, { Location: [location] })
    }
  }
  return { net: { request: (options: Record<string, unknown>) => new FakeRequest(options) } as unknown as Pick<Net, 'request'>, requests }
}

const init = (signal?: AbortSignal) => ({ redirect: 'manual' as const, credentials: 'omit' as const, signal: signal ?? new AbortController().signal, headers: { accept: 'application/json', 'cache-control': 'no-store' } })

describe('Electron network adapter', () => {
  it('issues the request with manual redirects and no credentials, and streams the response', async () => {
    const { net, requests } = fakeNet()
    const fetch = createElectronUpdateFetch(net)
    const pending = fetch(new URL('https://updates.example.invalid/releases/latest.json'), init())
    expect(requests).toHaveLength(1)
    // 没有 redirectPolicy：Electron 45 没有能拦住跳转的选项，靠的是回调里同步中止
    expect(requests[0].options).toEqual({ method: 'GET', url: 'https://updates.example.invalid/releases/latest.json', credentials: 'omit', useSessionCookies: false })
    expect(requests[0].headers).toEqual({ accept: 'application/json', 'cache-control': 'no-store' })
    expect(requests[0].ended).toBe(1)
    requests[0].reply(200, { 'Content-Length': ['2'], 'content-type': 'application/json' }, ['o', 'k'])
    const response = await pending
    expect(response.status).toBe(200)
    expect(response.url).toBe('')
    expect(response.redirected).toBe(false)
    expect(response.getHeader('content-length')).toBe('2')
    expect(response.getHeader('CONTENT-TYPE')).toBe('application/json')
    expect(response.getHeader('location')).toBeNull()
    expect(await new Response(response.body!).text()).toBe('ok')
  })

  it('hands a redirect to the backend as a response with Location, and aborts so the target is never requested', async () => {
    const { net, requests } = fakeNet()
    const pending = createElectronUpdateFetch(net)(new URL('https://updates.example.invalid/releases/latest.json'), init())
    requests[0].redirect(302, '/cdn/latest.json?token=secret')
    // abort 必须在回调里同步发出：回调返回之后 Electron 就会自己去跟随跳转
    expect(requests[0].aborted).toBe(1)
    const response = await pending
    expect(response.status).toBe(302)
    expect(response.getHeader('location')).toBe('/cdn/latest.json?token=secret')
    expect(response.body).toBeNull()
    // 之后到来的回答和 abort 事件都不再影响结果
    requests[0].reply(200)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(requests).toHaveLength(1)
    expect(response.status).toBe(302)
  })

  it('rejects on a network error and when the request is aborted by the caller', async () => {
    const { net, requests } = fakeNet()
    const fetch = createElectronUpdateFetch(net)
    const failing = fetch(new URL('https://updates.example.invalid/x'), init())
    requests[0].emit('error', new Error('net::ERR_CONNECTION_REFUSED'))
    await expect(failing).rejects.toThrow('net::ERR_CONNECTION_REFUSED')

    const controller = new AbortController()
    const aborted = fetch(new URL('https://updates.example.invalid/x'), init(controller.signal))
    controller.abort()
    expect(requests[1].aborted).toBe(1)
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' })

    const late = fetch(new URL('https://updates.example.invalid/x'), init(new AbortController().signal))
    requests[2].reply(200, {}, ['first'], false)
    const response = await late
    // 读到上限后后端取消正文：底层请求随之中止，不再读下去
    await response.body!.cancel()
    expect(requests[2].aborted).toBe(1)
  })
})
