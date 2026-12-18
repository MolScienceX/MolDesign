import { describe, expect, it } from 'vitest'
import { FORMAT_CAPABILITIES } from '../../packages/core/src/services/document/formatCapabilities'

describe('D1 交换格式能力表', () => {
  it('列出全部七种交换格式', () => {
    expect(Object.keys(FORMAT_CAPABILITIES).sort()).toEqual(
      ['mol-v2000', 'mol-v3000', 'rxn', 'sdf', 'smiles', 'cdxml', 'cdx'].sort(),
    )
  })

  it('SMILES 不保留二维坐标', () => {
    expect(FORMAT_CAPABILITIES.smiles.coordinates).toBe(false)
  })
})
