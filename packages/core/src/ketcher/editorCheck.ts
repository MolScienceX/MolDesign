import type { Ketcher } from 'ketcher-core'

export async function checkStructure(ketcher: Ketcher) {
  const types: Parameters<typeof ketcher.structService.check>[0]['types'] = [
    'valence', 'radicals', 'pseudoatoms', 'stereo', 'query', 'overlapping_atoms',
    'overlapping_bonds', 'rgroups', 'chiral', '3d', 'chiral_flag',
  ]
  return ketcher.structService.check({ struct: await ketcher.getKet(), types })
}

export async function getMoleculeProperties(ketcher: Ketcher) {
  return ketcher.calculate({
    struct: await ketcher.getKet(),
    properties: ['gross', 'molecular-weight', 'monoisotopic-mass', 'mass-composition'],
  })
}
