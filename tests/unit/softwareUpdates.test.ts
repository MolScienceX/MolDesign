import { describe, expect, it, vi } from 'vitest'
import { defaultUpdatePreferences, type UpdateReason, type UpdateStatus } from '../../shared/softwareUpdates'
import { UpdateAttemptError, UpdateController, type InstallSite, type ReadyInstaller, type UpdateBackend } from '../../shells/electron/main/updates/updateController'

const VERSION = '1.10.0'
const INSTALLER = `cache/MolDesign-${VERSION}-x64.exe`

function setup(preferences = defaultUpdatePreferences, pendingVersion?: string) {
  let last = 0
  const backend = {
    check: vi.fn<() => Promise<{ version: string } | undefined>>(async () => ({ version: VERSION })),
    download: vi.fn<UpdateBackend['download']>(async (progress) => { progress(37.8) }),
    verify: vi.fn<UpdateBackend['verify']>(async () => undefined),
    withReadyInstaller: vi.fn(async (version: string, use: (installer: ReadyInstaller) => Promise<unknown>) => use({ version, path: `cache/MolDesign-${version}-x64.exe` })),
    launch: vi.fn<UpdateBackend['launch']>(),
  }
  const savePreferences = vi.fn()
  const savePendingVersion = vi.fn()
  const published: UpdateStatus[] = []
  // Mock 的类型展开会丢掉泛型签名，交给控制器之前断言一次
  const controller = new UpdateController('1.9.0', backend as unknown as UpdateBackend, {
    preferences, savePreferences, pendingVersion, savePendingVersion,
    lastAutomaticCheck: () => last,
    recordAutomaticCheck: (time) => { last = time },
  }, (status) => published.push(status))
  return { controller, backend, published, savePreferences, savePendingVersion }
}

/** 可手动完成的 Promise，用于安排「最后复验」与用户操作的先后顺序。 */
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** 安装前的现场。默认一切妥当，`calls` 记下主进程按什么顺序问过它。 */
function quietSite(overrides: Partial<InstallSite> = {}) {
  const calls: string[] = []
  const site: InstallSite = {
    begin: () => { calls.push('begin') },
    end: () => { calls.push('end') },
    exitReason: () => 'install',
    settleDocuments: async () => { calls.push('settle'); return 'clean' },
    changed: () => undefined,
    oleActive: () => false,
    readonlyResultWindows: () => 0,
    confirmClosingResultWindows: async () => { calls.push('confirm'); return true },
    restart: async () => { calls.push('restart') },
    cancel: () => { calls.push('cancel') },
    holdWindow: () => false,
    reportDocuments: () => undefined,
    ...overrides,
  }
  return { site, calls }
}

describe('Windows software update state', () => {
  it('deduplicates checks and publishes download progress before an installer becomes ready', async () => {
    const { controller, backend, published } = setup()
    await Promise.all([controller.check(), controller.check(), controller.check()])
    expect(backend.check).toHaveBeenCalledTimes(1)
    expect(backend.download).toHaveBeenCalledTimes(1)
    expect(backend.verify).toHaveBeenCalledWith(VERSION)
    expect(published.map(({ phase, percent, failure }) => [phase, percent, failure])).toEqual([
      ['checking', undefined, undefined], ['available', undefined, undefined], ['downloading', 0, undefined], ['downloading', 38, undefined], ['ready', 100, undefined],
    ])
    expect(backend.launch).not.toHaveBeenCalled()
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
  })

  it('checks and downloads automatically in the background without touching any document', async () => {
    const { controller, backend, published } = setup()
    expect(await controller.check(true, 100)).toMatchObject({ phase: 'ready', version: VERSION })
    expect(backend.download).toHaveBeenCalledTimes(1)
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(backend.launch).not.toHaveBeenCalled()
    // 后台检查和下载只发布状态，不带任何需要用户处理的原因
    expect(published.every((status) => status.failure === undefined)).toBe(true)
    expect(await controller.check(true, 110)).toMatchObject({ phase: 'ready' })
    expect(backend.check).toHaveBeenCalledTimes(1)
  })

  it('respects disabled automatic checks and throttles repeated startup checks', async () => {
    const { controller, backend, savePreferences } = setup({ autoCheck: false, backgroundDownload: false })
    await controller.check(true, 100)
    expect(backend.check).not.toHaveBeenCalled()
    const preferences = { ...controller.status().preferences, autoCheck: true }
    controller.setPreferences(preferences)
    expect(savePreferences).toHaveBeenCalledWith(preferences)
    await controller.check(true, 100)
    await controller.check(true, 110)
    expect(backend.check).toHaveBeenCalledTimes(1)
    await controller.check()
    expect(backend.check).toHaveBeenCalledTimes(2)
    expect(controller.status().phase).toBe('available')
    expect(backend.download).not.toHaveBeenCalled()
    await controller.download()
    expect(controller.status().phase).toBe('ready')
  })

  it('restores the pending reminder without trusting a previously downloaded installer', async () => {
    const { controller, backend, savePendingVersion } = setup(defaultUpdatePreferences, VERSION)
    expect(controller.status()).toMatchObject({ phase: 'idle', version: VERSION })
    await controller.install(VERSION, quietSite().site)
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    await controller.check()
    expect(controller.status().phase).toBe('ready')
    expect(savePendingVersion).not.toHaveBeenCalled()
    const nextLaunch = setup(defaultUpdatePreferences, '1.9.0')
    expect(nextLaunch.controller.status().version).toBeUndefined()
    expect(nextLaunch.controller.initialStatus().updatedVersion).toBe('1.9.0')
    expect(nextLaunch.controller.initialStatus().updatedVersion).toBeUndefined()
    expect(nextLaunch.savePendingVersion).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('blocks a failed verification and can retry the download', async () => {
    const { controller, backend } = setup()
    backend.verify.mockRejectedValueOnce(new Error('signature mismatch'))
    expect(await controller.check()).toMatchObject({ phase: 'error', failure: 'download' })
    await controller.install(VERSION, quietSite().site)
    expect(backend.launch).not.toHaveBeenCalled()
    expect(await controller.download()).toMatchObject({ phase: 'ready' })
  })

  it('retries a check after a network error', async () => {
    const { controller, backend } = setup()
    backend.check.mockRejectedValueOnce(new Error('offline'))
    expect(await controller.check()).toMatchObject({ phase: 'error', failure: 'check' })
    expect(await controller.check()).toMatchObject({ phase: 'ready' })
  })

  it('interrupted download never becomes ready or installs; user retry re-downloads the same version and verifies before ready', async () => {
    const { controller, backend } = setup()
    backend.download.mockRejectedValueOnce(new Error('connection reset'))
    expect(await controller.check()).toMatchObject({ phase: 'error', failure: 'download', version: VERSION })
    expect(controller.status().phase).not.toBe('ready')
    await controller.install(VERSION, quietSite().site)
    expect(backend.launch).not.toHaveBeenCalled()
    expect(await controller.download()).toMatchObject({ phase: 'ready', version: VERSION })
    expect(backend.download).toHaveBeenCalledTimes(2)
    expect(backend.verify).toHaveBeenCalledTimes(1)
    expect(backend.verify).toHaveBeenCalledWith(VERSION)
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it('an unconfigured build requests nothing, and a current version never requests the package', async () => {
    const offline = new UpdateController('1.9.0', undefined, {
      lastAutomaticCheck: () => 0, recordAutomaticCheck: () => undefined, savePendingVersion: () => undefined,
      preferences: defaultUpdatePreferences, savePreferences: () => undefined,
    }, () => undefined)
    expect(await offline.check(true)).toMatchObject({ phase: 'unavailable' })
    expect(await offline.check()).toMatchObject({ phase: 'unavailable' })
    expect(await offline.download()).toMatchObject({ phase: 'unavailable' })
    await offline.install('1.10.0', quietSite().site)
    expect(offline.status().phase).toBe('unavailable')

    const { controller, backend } = setup()
    backend.check.mockResolvedValueOnce(undefined)
    expect(await controller.check(true, 100)).toMatchObject({ phase: 'current', version: undefined, releaseNotes: undefined })
    expect(backend.download).not.toHaveBeenCalled()
    expect(await controller.download()).toMatchObject({ phase: 'current' })
  })

  it('installs only the version the user confirmed, handing over the file that was verified last', async () => {
    const { controller, backend } = setup()
    await controller.check()
    const { site, calls } = quietSite()
    const wrong = quietSite()
    expect(await controller.install('1.10.4', wrong.site)).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'version-mismatch' })
    expect(backend.withReadyInstaller).not.toHaveBeenCalled()
    expect(wrong.calls).toEqual([])
    expect(await controller.install(VERSION, site)).toMatchObject({ phase: 'installing', failure: undefined, reason: undefined })
    expect(backend.withReadyInstaller).toHaveBeenCalledExactlyOnceWith(VERSION, expect.any(Function))
    expect(backend.launch).toHaveBeenCalledExactlyOnceWith({ version: VERSION, path: INSTALLER })
    expect(calls).toEqual(['begin', 'settle', 'confirm', 'restart', 'end'])
  })
})

describe('Windows software update install protection', () => {
  const ready = async () => {
    const state = setup()
    await state.controller.check()
    return state
  }

  it.each<[string, Partial<InstallSite>, UpdateReason]>([
    ['the user is quitting', { exitReason: () => 'quit' }, 'not-confirmed'],
    ['the system is shutting down', { exitReason: () => 'shutdown' }, 'not-confirmed'],
    ['the install was cancelled', { exitReason: () => 'cancelled' }, 'cancelled'],
    ['an OLE object is still being edited', { oleActive: () => true }, 'ole-active'],
    ['a window is not registered', { changed: () => 'unknown-window' }, 'unknown-window'],
    ['a background document became dirty', { changed: () => 'documents-changed' }, 'documents-changed'],
    ['the user cancelled the save prompt', { settleDocuments: async () => 'cancelled' }, 'save-cancelled'],
    ['saving did not complete', { settleDocuments: async () => 'failed' }, 'save-failed'],
    ['the wait was aborted', { settleDocuments: async () => 'aborted' }, 'cancelled'],
    ['the user cancelled closing read-only result windows', { readonlyResultWindows: () => 2, confirmClosingResultWindows: async () => false }, 'cancelled'],
  ])('stops without launching when %s', async (_label, overrides, reason) => {
    const { controller, backend } = await ready()
    const { site, calls } = quietSite(overrides)
    expect(await controller.install(VERSION, site)).toMatchObject({ phase: 'ready', failure: 'busy', reason })
    expect(backend.launch).not.toHaveBeenCalled()
    // 无论停在哪一步，现场都归还了：流程开始过一次，也结束过一次，没有重启
    expect(calls[0]).toBe('begin')
    expect(calls.at(-1)).toBe('end')
    expect(calls).not.toContain('restart')
  })

  it('checks the registered result windows after settling documents', async () => {
    const { controller, backend } = await ready()
    const { site, calls } = quietSite({ readonlyResultWindows: () => 1 })
    await controller.install(VERSION, site)
    expect(calls).toEqual(['begin', 'settle', 'confirm', 'restart', 'end'])
    expect(backend.launch).toHaveBeenCalledTimes(1)
  })

  it('checks the site again after saving and stops if it changed meanwhile', async () => {
    const { controller, backend } = await ready()
    const busy = quietSite({ changed: vi.fn<InstallSite['changed']>().mockReturnValueOnce(undefined).mockReturnValueOnce('ole-active') })
    expect(await controller.install(VERSION, busy.site)).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'ole-active' })
    expect(busy.calls).toEqual(['begin', 'settle', 'end'])
    // 保存期间来了关机信号，同样停止
    const shuttingDown = quietSite({ exitReason: vi.fn<InstallSite['exitReason']>().mockReturnValueOnce('install').mockReturnValueOnce('shutdown') })
    expect(await controller.install(VERSION, shuttingDown.site)).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'not-confirmed' })
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<InstallSite>, UpdateReason]>([
    ['a background document became dirty', { changed: () => 'documents-changed' }, 'documents-changed'],
    ['a new OLE object was opened', { oleActive: () => true, changed: () => 'ole-active' }, 'ole-active'],
    ['the user started quitting', { exitReason: vi.fn<InstallSite['exitReason']>().mockReturnValueOnce('install').mockReturnValue('quit') }, 'not-confirmed'],
    ['the system asked to shut down', { exitReason: vi.fn<InstallSite['exitReason']>().mockReturnValueOnce('install').mockReturnValue('shutdown') }, 'not-confirmed'],
    ['the install was cancelled', { exitReason: vi.fn<InstallSite['exitReason']>().mockReturnValueOnce('install').mockReturnValue('cancelled') }, 'cancelled'],
  ])('says what changed when the wait for the documents is interrupted by %s', async (_label, overrides, reason) => {
    const { controller, backend } = await ready()
    const { site } = quietSite({ settleDocuments: async () => 'aborted', ...overrides })
    expect(await controller.install(VERSION, site)).toMatchObject({ phase: 'ready', failure: 'busy', reason })
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it('a failed final verification voids ready and blocks the launch; the user downloads again before retrying', async () => {
    const { controller, backend } = await ready()
    backend.withReadyInstaller.mockRejectedValueOnce(new UpdateAttemptError('install', 'verification'))
    const { site, calls } = quietSite()
    expect(await controller.install(VERSION, site)).toMatchObject({ phase: 'error', failure: 'install', reason: 'verification' })
    expect(calls).toEqual(['begin', 'settle', 'confirm', 'end'])
    expect(backend.launch).not.toHaveBeenCalled()
    await controller.install(VERSION, site)
    expect(backend.withReadyInstaller).toHaveBeenCalledTimes(1)
    expect(await controller.download()).toMatchObject({ phase: 'ready' })
    await controller.install(VERSION, site)
    expect(backend.launch).toHaveBeenCalledTimes(1)
  })

  it('a launch failure keeps the windows open and allows exactly one retry', async () => {
    const { controller, backend } = await ready()
    backend.launch.mockImplementationOnce(() => { throw new Error('spawn failed') })
    const { site, calls } = quietSite()
    expect(await controller.install(VERSION, site)).toMatchObject({ phase: 'error', failure: 'install', reason: 'internal' })
    expect(calls).toEqual(['begin', 'settle', 'confirm', 'end'])
    expect(await controller.download()).toMatchObject({ phase: 'ready' })
    await controller.install(VERSION, site)
    expect(backend.launch).toHaveBeenCalledTimes(2)
    expect(calls).toEqual(['begin', 'settle', 'confirm', 'end', 'begin', 'settle', 'confirm', 'restart', 'end'])
  })

  it('repeated clicks while the final re-verification is pending launch exactly once', async () => {
    const { controller, backend } = await ready()
    const gate = deferred()
    backend.withReadyInstaller.mockImplementationOnce(async (version, use) => {
      await gate.promise
      return use({ version, path: INSTALLER })
    })
    const { site } = quietSite()
    const first = controller.install(VERSION, site)
    const second = controller.install(VERSION, site)
    const third = controller.install(VERSION, site)
    expect(backend.launch).not.toHaveBeenCalled()
    gate.resolve()
    const results = await Promise.all([first, second, third])
    expect(results.map((status) => status.phase)).toEqual(['installing', 'installing', 'installing'])
    expect(backend.launch).toHaveBeenCalledExactlyOnceWith({ version: VERSION, path: INSTALLER })
    expect(backend.withReadyInstaller).toHaveBeenCalledTimes(1)
  })

  it('cancelling while the final re-verification is pending stops the install', async () => {
    const { controller, backend } = await ready()
    const started = deferred()
    const gate = deferred()
    backend.withReadyInstaller.mockImplementationOnce(async (version, use) => {
      started.resolve()
      await gate.promise
      return use({ version, path: INSTALLER })
    })
    let cancelled = false
    const { site, calls } = quietSite({ cancel: () => { cancelled = true } })
    const installing = controller.install(VERSION, site)
    await started.promise
    await controller.cancel()
    expect(cancelled).toBe(true)
    expect(calls).toEqual(['begin', 'settle', 'confirm'])
    const repeated = controller.install(VERSION, site)
    gate.resolve()
    expect(await installing).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    expect(await repeated).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    expect(backend.launch).not.toHaveBeenCalled()
  })

  it('a check during the final re-verification neither replaces the package nor launches twice', async () => {
    const { controller, backend } = await ready()
    const gate = deferred()
    backend.withReadyInstaller.mockImplementationOnce(async (version, use) => {
      await gate.promise
      return use({ version, path: INSTALLER })
    })
    const installing = controller.install(VERSION, quietSite().site)
    expect((await controller.check()).phase).toBe('ready')
    expect(backend.check).toHaveBeenCalledTimes(1)
    gate.resolve()
    await installing
    expect(backend.launch).toHaveBeenCalledExactlyOnceWith({ version: VERSION, path: INSTALLER })
  })

  it('a newer version found after a failed install invalidates the old confirmation', async () => {
    const { controller, backend } = await ready()
    backend.withReadyInstaller.mockRejectedValueOnce(new UpdateAttemptError('install', 'verification'))
    await controller.install(VERSION, quietSite().site)
    backend.check.mockResolvedValueOnce({ version: '1.10.1' })
    expect(await controller.check()).toMatchObject({ phase: 'ready', version: '1.10.1' })
    expect(await controller.install(VERSION, quietSite().site)).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'version-mismatch' })
    await controller.install('1.10.1', quietSite().site)
    expect(backend.launch).toHaveBeenCalledExactlyOnceWith({ version: '1.10.1', path: 'cache/MolDesign-1.10.1-x64.exe' })
  })

  it.each<UpdateReason>([
    'not-configured', 'invalid-config', 'busy', 'cancelled', 'network', 'http-status', 'unsafe-redirect', 'response-too-large', 'response-invalid',
    'untrusted-manifest', 'cache', 'no-candidate', 'download-incomplete', 'verification', 'not-ready', 'internal',
  ])('publishes the reason %s as a translatable enum, never as a path or an address', async (reason) => {
    const { controller, backend, published } = setup()
    backend.check.mockRejectedValueOnce(new UpdateAttemptError('check', reason))
    expect(await controller.check()).toMatchObject({ phase: 'error', failure: 'check', reason })
    for (const entry of published) {
      expect(JSON.stringify(entry)).not.toMatch(/https?:|[A-Za-z]:[\\/]/)
    }
  })

  it('an unexpected error from the backend is reported as internal, without its message', async () => {
    const { controller, backend } = setup()
    backend.download.mockRejectedValueOnce(new UpdateAttemptError('download', 'network'))
    expect(await controller.check()).toMatchObject({ phase: 'error', failure: 'download', reason: 'network' })
    backend.download.mockRejectedValueOnce(new UpdateAttemptError('download', 'busy'))
    await controller.download()
    expect(controller.status()).toMatchObject({ failure: 'download', reason: 'busy' })
    backend.download.mockRejectedValueOnce(new Error('C:\\Users\\someone\\cache\\x.exe https://host/?token=secret'))
    await controller.download()
    expect(controller.status()).toMatchObject({ failure: 'download', reason: 'internal' })
    expect(JSON.stringify(controller.status())).not.toMatch(/someone|token/)
    // 后端正忙：取清单和下载按各自的环节报告；最后复验时正忙则保留就绪
    backend.check.mockRejectedValueOnce(new UpdateAttemptError('busy', 'busy'))
    expect(await controller.check()).toMatchObject({ phase: 'error', failure: 'check', reason: 'busy' })
    expect(await controller.check()).toMatchObject({ phase: 'ready' })
    backend.withReadyInstaller.mockRejectedValueOnce(new UpdateAttemptError('busy', 'busy'))
    expect(await controller.install(VERSION, quietSite().site)).toMatchObject({ phase: 'ready', failure: 'busy', reason: 'busy' })
  })
})
