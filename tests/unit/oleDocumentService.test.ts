import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  withSuppressedChanges: vi.fn(),
  setOleSession: vi.fn(),
  setMolecule: vi.fn(),
  clearHistory: vi.fn(),
  openOleSession: vi.fn(),
}))

vi.mock('../../packages/core/src/services/document/documentService', () => ({
  documentService: {
    withSuppressedChanges: mocks.withSuppressedChanges,
    setOleSession: mocks.setOleSession,
  },
}))
vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: {
    setMolecule: mocks.setMolecule,
    clearHistory: mocks.clearHistory,
  },
}))

import { oleDocumentService } from '../../packages/core/src/services/office/oleDocumentService'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.openOleSession.mockResolvedValue('ket-content')
  mocks.withSuppressedChanges.mockImplementation((operation: () => Promise<unknown>) => operation())
  mocks.setMolecule.mockResolvedValue(undefined)
  vi.stubGlobal('window', { desktopApi: { openOleSession: mocks.openOleSession } })
})

describe('oleDocumentService', () => {
  it('在 suppressChanges 范围内载入 OLE 结构后再重置会话', async () => {
    await oleDocumentService.open('session-id')

    expect(mocks.withSuppressedChanges).toHaveBeenCalledOnce()
    expect(mocks.setMolecule).toHaveBeenCalledWith('ket-content')
    expect(mocks.clearHistory).toHaveBeenCalledOnce()
    expect(mocks.setOleSession).toHaveBeenCalledWith('session-id')
  })
})
