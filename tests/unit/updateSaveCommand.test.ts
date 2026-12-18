import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandById } from '../../packages/core/src/services/commands/commandRegistry'
import { documentService } from '../../packages/core/src/services/document/documentService'
import { initPlatform, resetPlatformForTests, type PlatformServices } from '../../packages/core/src/platform'
import { subscribeShellEvent } from '../../packages/core/src/services/commands/shellEvents'

afterEach(() => {
  vi.restoreAllMocks()
  resetPlatformForTests()
})

function platform(hasUpdates = true) {
  const reportDocuments = vi.fn(async () => undefined)
  const close = vi.fn(async () => undefined)
  initPlatform({
    updates: hasUpdates ? { reportDocuments } : undefined,
    window: { windowControl: close },
  } as unknown as PlatformServices)
  return { reportDocuments, close }
}

describe('Save All and Close during an update', () => {
  const saveAll = () => commandById('file.saveAllAndClose').run()

  it('reports an incomplete save and leaves the document window open', async () => {
    const { reportDocuments, close } = platform()
    const notice = vi.fn()
    const unsub = subscribeShellEvent('document:notice', notice)
    vi.spyOn(documentService, 'saveAllAndClose').mockResolvedValue(false)
    try {
      await expect(saveAll()).resolves.toBe(false)
      expect(reportDocuments).toHaveBeenCalledExactlyOnceWith('not-saved')
      expect(close).not.toHaveBeenCalled()
      expect(notice).toHaveBeenCalledOnce()
    } finally {
      unsub()
    }
  })

  it('reports a thrown save error and still propagates the original error', async () => {
    const { reportDocuments, close } = platform()
    const error = new Error('save failed')
    vi.spyOn(documentService, 'saveAllAndClose').mockRejectedValue(error)
    reportDocuments.mockRejectedValueOnce(new Error('IPC disconnected'))
    await expect(saveAll()).rejects.toBe(error)
    expect(reportDocuments).toHaveBeenCalledExactlyOnceWith('not-saved')
    expect(close).not.toHaveBeenCalled()
  })

  it('uses the existing close path after success and does not report a save failure', async () => {
    const { reportDocuments, close } = platform()
    vi.spyOn(documentService, 'saveAllAndClose').mockResolvedValue(true)
    await expect(saveAll()).resolves.toBe(true)
    expect(reportDocuments).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledExactlyOnceWith('close')
  })

  it('an incomplete Web save works without an update port', async () => {
    const { close } = platform(false)
    vi.spyOn(documentService, 'saveAllAndClose').mockResolvedValue(false)
    await expect(saveAll()).resolves.toBe(false)
    expect(close).not.toHaveBeenCalled()
  })
})
