type Ketcher = NonNullable<Window['ketcher']>
import { getIsotopeComposition, type IsotopeCompositionService } from '../../../packages/core/src/ketcher/isotopeComposition'
import { getIsotopeTarget, type IsotopeTargetOrigin } from '../../../packages/core/src/ketcher/isotopeTarget'
import { calculateIsotopeDistribution } from '../../../packages/core/src/services/check/isotopeDistribution'

export { getIsotopeComposition, getIsotopeTarget, calculateIsotopeDistribution }
export { atomPosition, changeAtomToNitrogen } from '../../../packages/core/src/ketcher/testFixtures'
import { fixture } from '../../../packages/core/src/ketcher/testFixtures'
export const ketFormat = fixture.ketFormat
export { createChemicalPropertiesRequest } from '../../../packages/core/src/ketcher/chemicalPropertiesRequest'
export type { ChemicalPropertiesState, ChemicalPropertiesContext } from '../../../packages/core/src/ketcher/chemicalPropertiesRequest'

export async function calculateTarget(ketcher: Ketcher, origin: IsotopeTargetOrigin) {
  const target = getIsotopeTarget(ketcher.editor, origin)
  if (target.status !== 'ready' && target.status !== 'empty') return { target }
  const inputs: string[] = []
  const actual = ketcher.structService
  const service: IsotopeCompositionService = {
    check: (...args) => actual.check(...args),
    calculate: (...args) => { inputs.push(args[0].struct); return actual.calculate(...args) },
    toggleExplicitHydrogens: (...args) => actual.toggleExplicitHydrogens(...args),
  }
  const properties = target.status === 'empty' ? null : await service.calculate({ struct: target.ket,
    properties: ['gross', 'molecular-weight', 'monoisotopic-mass', 'mass-composition'] })
  const composition = await getIsotopeComposition(target.ket, service)
  return { target, properties, composition, distribution: calculateIsotopeDistribution(composition), inputs }
}
