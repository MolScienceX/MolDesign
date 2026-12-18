import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { access, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OfficeCopyRequest } from '../../shared/desktopContracts'
import { copyToOffice } from '../../shells/electron/main/officeService'

const appPaths = vi.hoisted(() => ({ root: '', userData: '' }))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => appPaths.root,
    getPath: () => appPaths.userData,
  },
}))
vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('../../shells/electron/shared/buildFlags', () => ({ BUILD_DIAGNOSTICS: false }))
vi.mock('../../shells/electron/main/documentManager', () => ({ MAX_DOCUMENT_BYTES: 64 * 1024 * 1024 }))

const payload: OfficeCopyRequest = {
  Ket: '{"root":{"nodes":[]}}',
  OleKet: 'moldesign-mold-base64/1\nAQID',
  Svg: '<svg><text>甲基</text></svg>',
  Mol: 'mol-test',
  Sdf: 'sdf-test',
  Smiles: 'CCC',
  Cdxml: '<CDXML/>',
  CdxBase64: 'AQID',
}

interface Handoff {
  binary: string
  verb: string
  requestPath: string
  body: OfficeCopyRequest
}

function observeHandoffs(exitCodes: number[]): Handoff[] {
  const handoffs: Handoff[] = []
  vi.mocked(spawn).mockImplementation((binary, args) => {
    const [verb, requestPath] = args as string[]
    handoffs.push({
      binary,
      verb,
      requestPath,
      body: JSON.parse(readFileSync(requestPath, 'utf8')) as OfficeCopyRequest,
    })

    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    })
    const code = exitCodes[handoffs.length - 1]
    queueMicrotask(() => child.emit('close', code))
    return child as ReturnType<typeof spawn>
  })
  return handoffs
}

describe.skipIf(process.platform !== 'win32')('Windows Office copy process handoff', () => {
  beforeEach(async () => {
    appPaths.root = await mkdtemp(path.join(os.tmpdir(), 'moldesign-office-handoff-test-'))
    appPaths.userData = appPaths.root
  })

  afterEach(async () => {
    vi.mocked(spawn).mockReset()
    await rm(appPaths.root, { recursive: true, force: true })
  })

  it('writes the full Office request as UTF-8 JSON and calls the x64 /Copy entry', async () => {
    const handoffs = observeHandoffs([0])

    await expect(copyToOffice(payload)).resolves.toBe('ole')
    expect(handoffs).toEqual([
      {
        binary: path.join(appPaths.root, 'resources', 'ole', 'x64', 'MolDesign.Ole.exe'),
        verb: '/Copy',
        requestPath: expect.any(String),
        body: payload,
      },
    ])
    await expect(access(handoffs[0].requestPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports a static copy only after three nonzero OLE process exits', async () => {
    const handoffs = observeHandoffs([1, 1, 1, 0])

    await expect(copyToOffice(payload)).resolves.toBe('static')
    expect(handoffs.map(({ verb }) => verb)).toEqual(['/Copy', '/Copy', '/Copy', 'copy'])
    expect(handoffs.map(({ body }) => body)).toEqual([payload, payload, payload, payload])
    expect(handoffs[3].binary).toBe(path.join(appPaths.root, 'resources', 'office', 'MolDesign.Office.exe'))
  })

  it('acknowledges only a complete editable copy without waiting for PowerPoint focus changes', async () => {
    const stdout = Object.assign(new EventEmitter(), { destroy: vi.fn() })
    const stderr = Object.assign(new EventEmitter(), { destroy: vi.fn() })
    const child = Object.assign(new EventEmitter(), { stdout, stderr, unref: vi.fn() })
    let request = ''
    vi.mocked(spawn).mockImplementationOnce((_binary, args) => {
      expect(args).toEqual(['/Copy', expect.any(String), '/FollowPowerPoint', String(process.pid)])
      request = (args as string[])[1]
      queueMicrotask(() => {
        stdout.emit('data', Buffer.from('MolDesign:clipboard-'))
        expect(child.unref).not.toHaveBeenCalled()
        stdout.emit('data', Buffer.from('ready\n'))
      })
      return child as unknown as ReturnType<typeof spawn>
    })
    await expect(copyToOffice(payload)).resolves.toBe('ole')
    expect(child.unref).toHaveBeenCalledOnce()
    expect(stdout.destroy).toHaveBeenCalledOnce()
    expect(stderr.destroy).toHaveBeenCalledOnce()
    await expect(access(request)).rejects.toMatchObject({ code: 'ENOENT' })
    child.emit('close', 0)
    expect(spawn).toHaveBeenCalledOnce()
  })
})
