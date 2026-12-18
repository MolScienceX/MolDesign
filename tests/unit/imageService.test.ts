import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  generateImage: vi.fn(),
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: { get: mocks.get },
}))

import { generateMoleculeSvg } from '../../packages/core/src/services/export/imageService'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.get.mockReturnValue({ generateImage: mocks.generateImage })
  mocks.generateImage.mockResolvedValue({ text: vi.fn().mockResolvedValue('<svg />') })
})

describe('generateMoleculeSvg', () => {
  it('使用 Indigo 默认透明背景，不覆盖背景颜色', async () => {
    await expect(generateMoleculeSvg('ket-content')).resolves.toBe('<svg />')
    expect(mocks.generateImage).toHaveBeenCalledWith('ket-content', {
      outputFormat: 'svg',
    })
  })
})
