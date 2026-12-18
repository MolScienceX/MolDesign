import { describe, expect, it, vi } from 'vitest'
import { defaultUpdatePreferences, type UpdatePreferences, type UpdateStatus } from '../../shared/softwareUpdates'
import { type InstallSite, type ReadyInstaller, type UpdateBackend } from '../../shells/electron/main/updates/updateController'
import { createUpdateService, type UpdateEnvironment } from '../../shells/electron/main/updates/updateService'

const VERSION = '1.10.0'

/** 可手动完成的 Promise。 */
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

/** 让已经排好的微任务跑完。 */
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve() }

/** 安装前的现场。默认一切妥当，`calls` 记下主进程按什么顺序问过它。 */
function fakeSite(overrides: Partial<InstallSite> = {}) {
  const calls: string[] = []
  const site: InstallSite = {
    begin: () => { calls.push('begin') },
    end: () => { calls.push('end') },
    exitReason: () => 'install',
    settleDocuments: async () => { calls.push('settle'); return 'clean' },
    changed: () => undefined,
    oleActive: () => false,
    readonlyResultWindows: () => 0,
    confirmClosingResultWindows: async () => true,
    restart: async () => { calls.push('restart') },
    cancel: () => { calls.push('cancel') },
    holdWindow: (id) => { calls.push(`hold:${id}`); return id === 7 },
    reportDocuments: (id) => { calls.push(`documents:${id}`) },
    ...overrides,
  }
  return { site, calls }
}

function setup(overrides: Partial<UpdateEnvironment> = {}, preferences: UpdatePreferences = defaultUpdatePreferences) {
  const backend = {
    check: vi.fn(async () => ({ version: VERSION })),
    download: vi.fn<UpdateBackend['download']>(async (progress) => { progress(50) }),
    verify: vi.fn<UpdateBackend['verify']>(async () => undefined),
    withReadyInstaller: vi.fn(async (version: string, use: (installer: ReadyInstaller) => Promise<unknown>) => use({ version, path: `cache/MolDesign-${version}-x64.exe` })),
    launch: vi.fn<UpdateBackend['launch']>(async () => undefined),
  }
  const { site, calls } = fakeSite()
  const published: UpdateStatus[] = []
  let lastAutomaticCheck = 0
  const environment: UpdateEnvironment = {
    currentVersion: '1.9.0',
    // Mock 的类型展开会丢掉泛型签名，交给控制器之前断言一次
    backend: backend as unknown as UpdateBackend,
    site,
    prepared: Promise.resolve(),
    publish: (status) => published.push(status),
    storage: {
      preferences, savePreferences: vi.fn(), pendingVersion: undefined, savePendingVersion: vi.fn(),
      lastAutomaticCheck: () => lastAutomaticCheck,
      recordAutomaticCheck: (time) => { lastAutomaticCheck = time },
    },
    ...overrides,
  }
  return { service: createUpdateService(environment), backend, site, calls, published, environment }
}

describe('update service', () => {
  it('routes every request to the controller with the install site of the environment', async () => {
    const { service, backend, calls } = setup()
    expect(service.status()).toMatchObject({ phase: 'idle', currentVersion: '1.9.0' })
    await expect(service.check()).resolves.toMatchObject({ phase: 'ready', version: VERSION })
    expect(backend.download).toHaveBeenCalledOnce()

    expect(service.holdWindow(7)).toBe(true)
    expect(service.holdWindow(8)).toBe(false)
    service.reportDocuments(9)
    expect(calls).toEqual(['hold:7', 'hold:8', 'documents:9'])

    await expect(service.install('9.9.9')).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'version-mismatch' })
    await expect(service.install(VERSION)).resolves.toMatchObject({ phase: 'installing', failure: undefined })
    expect(calls.slice(3)).toEqual(['begin', 'settle', 'restart', 'end'])
    expect(backend.launch).toHaveBeenCalledOnce()

    await expect(service.setPreferences({ autoCheck: false, backgroundDownload: true })).resolves.toMatchObject({
      preferences: { autoCheck: false, backgroundDownload: true },
    })
  })

  it('starts one automatic check on the first ready renderer, and it downloads in the background', async () => {
    const { service, backend } = setup()
    service.rendererReady()
    service.rendererReady()
    await settle()
    expect(backend.check).toHaveBeenCalledOnce()
    expect(backend.download).toHaveBeenCalledOnce()
    service.rendererReady()
    await settle()
    expect(backend.check).toHaveBeenCalledOnce()
  })

  it('does nothing on a ready renderer when there is no backend', async () => {
    const { service, published } = setup({ backend: undefined })
    service.rendererReady()
    service.rendererReady()
    await settle()
    expect(published).toEqual([])
    await expect(service.check()).resolves.toMatchObject({ phase: 'unavailable' })
  })

  it('does not check automatically when the user turned automatic checks off', async () => {
    const { service, backend } = setup({}, { autoCheck: false, backgroundDownload: true })
    service.rendererReady()
    await settle()
    expect(backend.check).not.toHaveBeenCalled()
    // 手动检查不受这个偏好影响
    await expect(service.check()).resolves.toMatchObject({ phase: 'ready' })
    expect(backend.check).toHaveBeenCalledOnce()
  })

  it('leaves the package alone when the background download is turned off', async () => {
    const { service, backend } = setup({}, { autoCheck: true, backgroundDownload: false })
    service.rendererReady()
    await settle()
    expect(service.status()).toMatchObject({ phase: 'available', version: VERSION })
    expect(backend.download).not.toHaveBeenCalled()
    // 用户要了才下载
    await expect(service.download()).resolves.toMatchObject({ phase: 'ready' })
    expect(backend.download).toHaveBeenCalledOnce()
  })

  it('waits for the cache directory before the automatic check', async () => {
    const prepared = deferred()
    const { service, backend } = setup({ prepared: prepared.promise })
    service.rendererReady()
    await settle()
    expect(backend.check).not.toHaveBeenCalled()
    prepared.resolve()
    await settle()
    expect(backend.check).toHaveBeenCalledOnce()
  })

  it('waits for the cache directory before a manual check', async () => {
    const prepared = deferred()
    const { service, backend } = setup({ prepared: prepared.promise })
    const checking = service.check()
    await settle()
    expect(backend.check).not.toHaveBeenCalled()
    prepared.resolve()
    await expect(checking).resolves.toMatchObject({ phase: 'ready' })
    expect(backend.check).toHaveBeenCalledOnce()
  })

  it('still works when tidying the cache directory fails', async () => {
    const { service, backend } = setup({ prepared: Promise.reject(new Error('directory is busy')) })
    service.rendererReady()
    await expect(service.check()).resolves.toMatchObject({ phase: 'ready' })
    expect(backend.check).toHaveBeenCalledOnce()
  })

  it('does not hold an install back, so a cancel in the same tick still counts', async () => {
    const gate = deferred()
    const slow = fakeSite()
    const { service, backend } = setup({ prepared: gate.promise, site: slow.site })
    const checking = service.check()
    gate.resolve()
    await expect(checking).resolves.toMatchObject({ phase: 'ready' })

    const installing = service.install(VERSION)
    // 同一拍里放手（先不等它）：安装没有等任何东西，现场已经知道这次尝试
    const cancelling = service.cancel()
    expect(slow.calls).toEqual(['cancel'])
    await cancelling
    await expect(installing).resolves.toMatchObject({ phase: 'ready', failure: 'busy', reason: 'cancelled' })
    expect(backend.launch).not.toHaveBeenCalled()
    expect(slow.calls).toEqual(['cancel', 'begin', 'end'])
  })

  it('reports an install as failed when the app did not restart', async () => {
    const restart = deferred()
    const slow = fakeSite({ restart: () => { slow.calls.push('restart'); return restart.promise } })
    const { service, backend } = setup({ site: slow.site })
    await service.check()
    const installing = service.install(VERSION)
    await settle()
    expect(service.status()).toMatchObject({ phase: 'installing' })
    expect(backend.launch).toHaveBeenCalledOnce()

    service.installFailed()
    expect(service.status()).toMatchObject({ phase: 'error', failure: 'install', reason: 'internal' })
    restart.resolve()
    await expect(installing).resolves.toMatchObject({ phase: 'error', failure: 'install' })
    expect(slow.calls).toEqual(['begin', 'settle', 'restart', 'end'])

    // 不在安装中时这一句没有作用
    service.installFailed()
    expect(service.status()).toMatchObject({ phase: 'error', failure: 'install' })
  })

  it('leaves installFailed alone outside an install', () => {
    const { service } = setup()
    service.installFailed()
    expect(service.status()).toMatchObject({ phase: 'idle' })
  })
})
