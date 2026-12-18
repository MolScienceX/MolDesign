import type { BasicChemicalProperties, ChemicalPropertiesState } from '../../packages/core/src/ketcher/chemicalPropertiesRequest'
import { calculateIsotopeDistribution } from '../../packages/core/src/services/check/isotopeDistribution'

type Ready = Extract<ChemicalPropertiesState, { status: 'ready' }>

function reference(elements: Record<string, number>, properties: BasicChemicalProperties): Ready {
  const composition: Ready['composition'] = { kind: 'known', charge: 0, elements,
    hydrogens: { implicit: elements.H ?? 0, explicit: 0, fixed: 0 } }
  const distribution = calculateIsotopeDistribution(composition)
  if (distribution.status !== 'ok') throw new Error(distribution.status)
  return { status: 'ready', requestId: 1,
    target: { status: 'ready', ket: 'test-only-snapshot', sourceKet: 'test-only-snapshot', scope: 'document',
      atomIds: [], bondIds: [], componentCount: 1, selection: {},
      origin: { tabId: 'view-fixture', documentId: 'view-fixture', revision: 1, selectionRevision: 1 } },
    properties, composition, distribution }
}

// Basic values were captured from Indigo; peak references are independently asserted by the tests.
const benzene = reference({ C: 6, H: 6 }, { gross: 'C6 H6', 'molecular-weight': '78.1139982',
  'monoisotopic-mass': '78.0469501', 'mass-composition': 'C 92.26 H 7.74' })
const bromine = reference({ C: 1, H: 2, Br: 2 }, { gross: 'C H2 Br2', 'molecular-weight': '173.8349984',
  'monoisotopic-mass': '171.8523200', 'mass-composition': 'C 6.91 H 1.16 Br 91.93' })
const ethanol = reference({ C: 2, H: 6, O: 1 }, { gross: 'C2 H6 O', 'molecular-weight': '46.0689991',
  'monoisotopic-mass': '46.0418651', 'mass-composition': 'C 52.14 H 13.13 O 34.73' })

// Single-peak and dense cases are synthetic display inputs, not chemical accuracy references.
const single: Ready = { ...benzene, properties: { ...benzene.properties, gross: 'Single-peak fixture' },
  distribution: { status: 'ok', peaks: [{ mass: 78.04695019338, probability: 1, relativeIntensity: 100 }],
    retainedProbability: 1, omittedProbability: 0, mergeToleranceDa: 0.000001, minRelativeIntensity: 0.01, combinations: 1 } }
const dense: Ready = { ...benzene, properties: { ...benzene.properties, gross: 'Dense display fixture' },
  distribution: { status: 'ok', peaks: Array.from({ length: 240 }, (_, index) => ({
    mass: 100.0000001 + index * 0.00000001, probability: 1 / 240, relativeIntensity: index === 120 ? 100 : 1 + index % 79,
  })), retainedProbability: 1, omittedProbability: 0, mergeToleranceDa: 0, minRelativeIntensity: 0, combinations: 240 } }

export const viewSamples = { benzene, bromine, ethanol, single, dense }
