import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Registry } from '../../shared/officialState'
import { archiveName } from '../../shared/officialArchive'

const host = vi.hoisted(() => ({ profile: '', capture: vi.fn() }))
vi.mock('electron', () => ({ app: { isPackaged: true, getPath: () => host.profile, getVersion: () => '1.12.8' } }))
vi.mock('../../shells/electron/main/pluginView', () => ({ offerView: vi.fn() }))
vi.mock('../../shells/electron/main/pluginVerifier', () => ({ initialTrust: vi.fn() }))
vi.mock('../../shells/electron/main/pluginSwitch', () => ({ desktopManager: host.capture }))

it('Linux install and removal affect only the active user, preserving shared package media', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'moldesign-media-'))
  host.profile = path.join(temp, 'profile')
  const resources = path.join(temp, 'resources')
  await mkdir(resources)
  const original = { platform: process.platform, resourcesPath: process.resourcesPath }
  vi.stubGlobal('__OFFICIAL_PACKAGE__', {})
  try {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
    await import('../../shells/electron/main/officialPackage')
    const disk = host.capture.mock.calls[0][1] as Registry
    const files = [archiveName, 'MolSpect-NMR-offline.mdpkg']
    for (const name of files) await writeFile(path.join(resources, name), 'seed')
    const state = { digest: '', disabled: false, holds: [] }
    await disk.commit({ ...state, mode: 'enabled' }, Buffer.from('local'))
    expect(await disk.seed()).toEqual(Buffer.from('seed'))
    await disk.commit({ ...state, mode: 'removed' }, null)
    expect((await disk.state())?.mode).toBe('removed')
    await expect(disk.read()).rejects.toMatchObject({ code: 'ENOENT' })
    for (const name of files) expect(await readFile(path.join(resources, name), 'utf8')).toBe('seed')
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) Reflect.deleteProperty(process, key)
      else Object.defineProperty(process, key, { value, configurable: true })
    }
    vi.unstubAllGlobals()
    await rm(temp, { recursive: true, force: true })
  }
})
