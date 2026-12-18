import { NATURAL_ISOTOPES } from './isotopeData'

export interface Isotope {
  readonly massNumber: number
  readonly mass: number
  readonly abundance: number
}

export type IsotopeTable = Readonly<Record<string, readonly Isotope[]>>

export type MolecularComposition = {
  readonly kind: 'known'
  readonly charge: number
  readonly elements: Readonly<Record<string, number>>
  readonly fixedIsotopes?: readonly {
    readonly element: string
    readonly massNumber: number
    readonly count: number
  }[]
} | {
  readonly kind: 'unknown'
  readonly reason: string
}

export interface IsotopePeak {
  mass: number
  probability: number
  relativeIntensity: number
}

export interface DistributionOptions {
  readonly mergeToleranceDa?: number
  readonly minRelativeIntensity?: number
}

export const ISOTOPE_DISTRIBUTION_LIMITS = Object.freeze({
  maxAtoms: 10_000,
  maxCombinations: 200_000,
  maxOperations: 1_000_000,
  maxIsotopesPerElement: 16,
})

export type DistributionError = 'empty-composition' | 'unknown-composition' | 'non-neutral'
  | 'invalid-count' | 'missing-isotope-data' | 'invalid-isotope-data' | 'invalid-options' | 'limit-exceeded'

export type IsotopeDistributionResult = {
  status: 'ok'
  peaks: IsotopePeak[]
  retainedProbability: number
  omittedProbability: number
  mergeToleranceDa: number
  minRelativeIntensity: number
  combinations: number
} | {
  status: DistributionError
  detail: string
}

type ProbabilityPeak = Pick<IsotopePeak, 'mass' | 'probability'>

function failure(status: DistributionError, detail: string): IsotopeDistributionResult {
  return { status, detail }
}

function countStates(atoms: number, isotopes: number): number {
  let states = 1
  for (let i = 1; i < isotopes; i += 1) {
    states = states * (atoms + i) / i
    if (states > ISOTOPE_DISTRIBUTION_LIMITS.maxCombinations) return Infinity
  }
  return Math.round(states)
}

function elementDistribution(count: number, isotopes: readonly Isotope[], logFactorials: number[]): ProbabilityPeak[] {
  const peaks: ProbabilityPeak[] = []
  const logAbundances = isotopes.map((isotope) => Math.log(isotope.abundance))
  function visit(index: number, remaining: number, mass: number, logProbability: number): void {
    const isotope = isotopes[index]
    if (index === isotopes.length - 1) {
      const probability = Math.exp(logProbability - logFactorials[remaining] + remaining * logAbundances[index])
      if (probability > 0) peaks.push({ mass: mass + remaining * isotope.mass, probability })
      return
    }
    for (let n = 0; n <= remaining; n += 1) {
      visit(index + 1, remaining - n, mass + n * isotope.mass,
        logProbability - logFactorials[n] + n * logAbundances[index])
    }
  }
  visit(0, count, 0, logFactorials[count])
  return peaks
}

// elements counts only natural-abundance atoms; fixedIsotopes are additional atoms, never subtracted twice.
export function calculateIsotopeDistribution(
  composition: MolecularComposition,
  options: DistributionOptions = {},
  data: IsotopeTable = NATURAL_ISOTOPES,
): IsotopeDistributionResult {
  if (!composition || composition.kind !== 'known') {
    return failure('unknown-composition', composition?.kind === 'unknown' ? composition.reason : 'Composition is not resolved')
  }
  if (!Number.isSafeInteger(composition.charge)) return failure('unknown-composition', 'Charge is not resolved')
  if (composition.charge !== 0) return failure('non-neutral', 'Only neutral compositions are supported')
  const mergeToleranceDa = options.mergeToleranceDa ?? 1e-6
  const minRelativeIntensity = options.minRelativeIntensity ?? 0.01
  if (!Number.isFinite(mergeToleranceDa) || mergeToleranceDa < 0 || mergeToleranceDa > 0.1
    || !Number.isFinite(minRelativeIntensity) || minRelativeIntensity < 0 || minRelativeIntensity > 100) {
    return failure('invalid-options', 'Merge tolerance must be 0..0.1 Da and intensity cutoff 0..100 percent')
  }
  if (!composition.elements || typeof composition.elements !== 'object' || Array.isArray(composition.elements)
    || (composition.fixedIsotopes !== undefined && !Array.isArray(composition.fixedIsotopes))) {
    return failure('unknown-composition', 'Expected element counts and optional fixed isotope counts')
  }
  const entries = Object.entries(composition.elements).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const fixed = composition.fixedIsotopes ?? []
  if (entries.length > 118 || fixed.length > ISOTOPE_DISTRIBUTION_LIMITS.maxAtoms) {
    return failure('limit-exceeded', 'Too many composition entries')
  }
  let atomCount = 0
  for (const count of [...entries.map(([, n]) => n), ...fixed.map((atom) => atom?.count)]) {
    if (!Number.isSafeInteger(count) || count < 0) return failure('invalid-count', 'Counts must be nonnegative safe integers')
    if (count > ISOTOPE_DISTRIBUTION_LIMITS.maxAtoms - atomCount) {
      return failure('limit-exceeded', `Atom count exceeds ${ISOTOPE_DISTRIBUTION_LIMITS.maxAtoms}`)
    }
    atomCount += count
  }
  if (atomCount === 0) return failure('empty-composition', 'No atoms')

  const naturalAtoms = entries.filter(([, count]) => count > 0)
  const fixedAtoms = fixed.filter((atom) => atom.count > 0)
  const tables = new Map<string, readonly Isotope[]>()
  for (const element of new Set([...naturalAtoms.map(([symbol]) => symbol), ...fixedAtoms.map((atom) => atom.element)])) {
    if (typeof element !== 'string' || !/^[A-Z][a-z]?$/.test(element)) {
      return failure('unknown-composition', `Unresolved element: ${element}`)
    }
    const isotopes = Object.hasOwn(data, element) ? data[element] : undefined
    if (!isotopes || isotopes.length === 0) return failure('missing-isotope-data', element)
    if (!Array.isArray(isotopes) || isotopes.length > ISOTOPE_DISTRIBUTION_LIMITS.maxIsotopesPerElement) {
      return failure('invalid-isotope-data', element)
    }
    const massNumbers = new Set<number>()
    let abundance = 0
    for (const isotope of isotopes) {
      if (!isotope || !Number.isSafeInteger(isotope.massNumber) || isotope.massNumber <= 0
        || !Number.isFinite(isotope.mass) || isotope.mass <= 0 || !Number.isFinite(isotope.mass * atomCount)
        || !Number.isFinite(isotope.abundance) || isotope.abundance < 0 || isotope.abundance > 1
        || massNumbers.has(isotope.massNumber)) {
        return failure('invalid-isotope-data', element)
      }
      massNumbers.add(isotope.massNumber)
      abundance += isotope.abundance
    }
    if (Math.abs(abundance - 1) > 1e-6) return failure('invalid-isotope-data', `${element}: abundances must sum to one`)
    tables.set(element, isotopes.map((isotope) => ({ ...isotope, abundance: isotope.abundance / abundance })))
  }

  let fixedMass = 0
  for (const atom of fixedAtoms.sort((a, b) => a.element < b.element ? -1 : a.element > b.element ? 1 : a.massNumber - b.massNumber)) {
    if (!Number.isSafeInteger(atom.massNumber) || atom.massNumber <= 0) return failure('invalid-count', 'Invalid fixed isotope mass number')
    const isotope = tables.get(atom.element)!.find((entry) => entry.massNumber === atom.massNumber)
    if (!isotope) return failure('missing-isotope-data', `${atom.element}-${atom.massNumber}`)
    fixedMass += isotope.mass * atom.count
  }
  const groups = naturalAtoms.map(([element, count]) => ({
    count,
    isotopes: tables.get(element)!.filter((isotope) => isotope.abundance > 0).sort((a, b) => a.massNumber - b.massNumber),
  }))
  let combinations = 1
  let operations = 0
  for (const group of groups) {
    const states = countStates(group.count, group.isotopes.length)
    if (states > ISOTOPE_DISTRIBUTION_LIMITS.maxCombinations / combinations) {
      return failure('limit-exceeded', `Isotope combinations exceed ${ISOTOPE_DISTRIBUTION_LIMITS.maxCombinations}`)
    }
    combinations *= states
    operations += states * group.isotopes.length + combinations
    if (operations > ISOTOPE_DISTRIBUTION_LIMITS.maxOperations) {
      return failure('limit-exceeded', `Estimated operations exceed ${ISOTOPE_DISTRIBUTION_LIMITS.maxOperations}`)
    }
  }

  const logFactorials = [0]
  for (let n = 1; n <= atomCount; n += 1) logFactorials[n] = logFactorials[n - 1] + Math.log(n)
  let peaks: ProbabilityPeak[] = [{ mass: fixedMass, probability: 1 }]
  for (const group of groups) {
    const distribution = elementDistribution(group.count, group.isotopes, logFactorials)
    const next: ProbabilityPeak[] = []
    for (const left of peaks) {
      for (const right of distribution) {
        const probability = left.probability * right.probability
        if (probability > 0) next.push({ mass: left.mass + right.mass, probability })
      }
    }
    peaks = next
  }
  peaks.sort((a, b) => a.mass - b.mass)
  const merged: ProbabilityPeak[] = []
  let startMass = -Infinity
  for (const peak of peaks) {
    const previous = merged[merged.length - 1]
    // Anchor to the lightest mass, not the moving centroid, to avoid chaining across the tolerance.
    if (previous && peak.mass - startMass <= mergeToleranceDa) {
      const probability = previous.probability + peak.probability
      previous.mass += (peak.mass - previous.mass) * (peak.probability / probability)
      previous.probability = probability
    } else {
      merged.push({ ...peak })
      startMass = peak.mass
    }
  }
  const baseProbability = merged.reduce((max, peak) => Math.max(max, peak.probability), 0)
  const result = merged.map((peak) => ({ ...peak, relativeIntensity: peak.probability / baseProbability * 100 }))
    .filter((peak) => peak.relativeIntensity >= minRelativeIntensity)
  const retainedProbability = result.reduce((sum, peak) => sum + peak.probability, 0)
  return {
    status: 'ok',
    peaks: result,
    retainedProbability,
    omittedProbability: Math.max(0, 1 - retainedProbability),
    mergeToleranceDa,
    minRelativeIntensity,
    combinations,
  }
}
