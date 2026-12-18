import { describe, expect, it, vi } from 'vitest'
import {
  calculateIsotopeDistribution,
  ISOTOPE_DISTRIBUTION_LIMITS,
  type IsotopeDistributionResult,
  type IsotopeTable,
  type MolecularComposition,
} from '../../packages/core/src/services/check/isotopeDistribution'
import { ISOTOPE_DATA_NOTICE, ISOTOPE_DATA_SOURCE, NATURAL_ISOTOPES } from '../../packages/core/src/services/check/isotopeData'

function known(elements: Record<string, number>, fixedIsotopes?: Extract<MolecularComposition, { kind: 'known' }>['fixedIsotopes']): MolecularComposition {
  return { kind: 'known', charge: 0, elements, fixedIsotopes }
}

function success(result: IsotopeDistributionResult) {
  expect(result.status).toBe('ok')
  if (result.status !== 'ok') throw new Error(result.detail)
  return result
}

// Independently transcribed NIST January 2015 values; do not derive expected values from the production table.
const carbon = [{ mass: 12, p: 0.9893 }, { mass: 13.00335483507, p: 0.0107 }]
const hydrogen = [{ mass: 1.00782503223, p: 0.999885 }, { mass: 2.01410177812, p: 0.000115 }]
const chlorine = [{ mass: 34.968852682, p: 0.7576 }, { mass: 36.965902602, p: 0.2424 }]

function enumerateAtoms(atoms: Array<Array<{ mass: number; p: number }>>) {
  const merged = new Map<string, { weightedMass: number; probability: number }>()
  function visit(index: number, mass: number, probability: number): void {
    if (index === atoms.length) {
      const key = mass.toFixed(8)
      const previous = merged.get(key) ?? { weightedMass: 0, probability: 0 }
      previous.weightedMass += mass * probability
      previous.probability += probability
      merged.set(key, previous)
      return
    }
    for (const isotope of atoms[index]) visit(index + 1, mass + isotope.mass, probability * isotope.p)
  }
  visit(0, 0, 1)
  const base = Math.max(...Array.from(merged.values(), (peak) => peak.probability))
  return Array.from(merged.values(), (peak) => ({
    mass: peak.weightedMass / peak.probability,
    probability: peak.probability,
    relativeIntensity: peak.probability / base * 100,
  })).sort((a, b) => a.mass - b.mass)
}

describe('neutral isotope distribution references', () => {
  it('matches AC-023 benzene without conflating deuterium with the carbon-13 peak', () => {
    const result = success(calculateIsotopeDistribution(known({ C: 6, H: 6 })))
    expect(result.peaks[0].mass).toBeCloseTo(78.04695019338, 10)
    expect(result.peaks[0].relativeIntensity).toBe(100)
    expect(result.peaks[0].probability).toBeCloseTo(0.9893 ** 6 * 0.999885 ** 6, 12)
    expect(result.peaks[1].mass).toBeCloseTo(79.05030502845, 10)
    expect(result.peaks[1].relativeIntensity).toBeCloseTo(6 * 0.0107 / 0.9893 * 100, 10)
    expect(result.peaks[2].mass).toBeCloseTo(79.05322693927, 10)
    expect(result.peaks[2].relativeIntensity).toBeCloseTo(6 * 0.000115 / 0.999885 * 100, 10)
    expect(result.peaks[0].mass).toBeCloseTo(78.04695, 5)
    expect(result.peaks[1].mass).toBeCloseTo(79.05031, 5)
    expect(result.omittedProbability).toBeGreaterThan(0)
  })

  it('matches all 4096 benzene isotopologues enumerated independently', () => {
    const expected = enumerateAtoms([...Array.from({ length: 6 }, () => carbon), ...Array.from({ length: 6 }, () => hydrogen)])
    const result = success(calculateIsotopeDistribution(known({ C: 6, H: 6 }), { minRelativeIntensity: 0 }))
    expect(result.combinations).toBe(49)
    expect(result.peaks).toHaveLength(expected.length)
    result.peaks.forEach((peak, index) => {
      expect(peak.mass).toBeCloseTo(expected[index].mass, 9)
      expect(peak.probability).toBeCloseTo(expected[index].probability, 12)
      expect(peak.relativeIntensity).toBeCloseTo(expected[index].relativeIntensity, 9)
    })
    expect(result.retainedProbability).toBeCloseTo(1, 12)
  })

  it('matches all 32 CH2Cl2 assignments rather than just nominal M and M+2 peaks', () => {
    const expected = enumerateAtoms([carbon, hydrogen, hydrogen, chlorine, chlorine])
    const result = success(calculateIsotopeDistribution(known({ C: 1, H: 2, Cl: 2 }), { minRelativeIntensity: 0 }))
    expect(result.peaks).toHaveLength(18)
    result.peaks.forEach((peak, index) => {
      expect(peak.mass).toBeCloseTo(expected[index].mass, 9)
      expect(peak.probability).toBeCloseTo(expected[index].probability, 12)
      expect(peak.relativeIntensity).toBeCloseTo(expected[index].relativeIntensity, 9)
    })
    expect(result.peaks[0].mass).toBeCloseTo(83.95335542846, 10)
    const m2 = result.peaks.find((peak) => Math.abs(peak.mass - 85.95040534846) < 1e-9)!
    expect(m2.relativeIntensity).toBeCloseTo(2 * 0.2424 / 0.7576 * 100, 10)
  })

  it('matches all nine O2 atom assignments with three naturally abundant isotopes', () => {
    const oxygen = [
      { mass: 15.99491461957, p: 0.99757 },
      { mass: 16.99913175650, p: 0.00038 },
      { mass: 17.99915961286, p: 0.00205 },
    ]
    const expected = enumerateAtoms([oxygen, oxygen])
    const result = success(calculateIsotopeDistribution(known({ O: 2 }), { minRelativeIntensity: 0 }))
    expect(result.combinations).toBe(6)
    expect(result.peaks).toHaveLength(6)
    result.peaks.forEach((peak, index) => {
      expect(peak.mass).toBeCloseTo(expected[index].mass, 10)
      expect(peak.probability).toBeCloseTo(expected[index].probability, 12)
      expect(peak.relativeIntensity).toBeCloseTo(expected[index].relativeIntensity, 10)
    })
    expect(result.retainedProbability).toBeCloseTo(1, 12)
  })

  it('normalizes Br2 to its middle peak, not its lightest peak', () => {
    const result = success(calculateIsotopeDistribution(known({ Br: 2 })))
    const probabilities = [0.5069 ** 2, 2 * 0.5069 * 0.4931, 0.4931 ** 2]
    const masses = [157.8366752, 159.8346273, 161.8325794]
    expect(result.peaks).toHaveLength(3)
    result.peaks.forEach((peak, i) => {
      expect(peak.mass).toBeCloseTo(masses[i], 10)
      expect(peak.probability).toBeCloseTo(probabilities[i], 12)
      expect(peak.relativeIntensity).toBeCloseTo(probabilities[i] / probabilities[1] * 100, 10)
    })
    expect(result.peaks[1].relativeIntensity).toBe(100)
    expect(result.peaks[0].relativeIntensity).toBeLessThan(52)
  })

  it('adds fixed carbon-13 to natural atoms without applying its natural abundance', () => {
    const result = success(calculateIsotopeDistribution(known({ C: 1, H: 6, O: 1 }, [{ element: 'C', massNumber: 13, count: 1 }])))
    expect(result.peaks[0].mass).toBeCloseTo(47.04521964802, 10)
    expect(result.peaks[0].probability).toBeCloseTo(0.9893 * 0.999885 ** 6 * 0.99757, 12)
    expect(result.peaks[0].relativeIntensity).toBe(100)
    const carbon13 = result.peaks.find((peak) => Math.abs(peak.mass - 48.04857448309) < 1e-9)!
    expect(carbon13.relativeIntensity).toBeCloseTo(0.0107 / 0.9893 * 100, 10)
  })

  it('handles fixed deuterium separately from remaining natural hydrogen', () => {
    const result = success(calculateIsotopeDistribution(known({ H: 1 }, [{ element: 'H', massNumber: 2, count: 1 }]), { minRelativeIntensity: 0 }))
    expect(result.peaks).toHaveLength(2)
    expect(result.peaks[0].mass).toBeCloseTo(3.02192681035, 11)
    expect(result.peaks[0].probability).toBeCloseTo(0.999885, 12)
    expect(result.peaks[1].mass).toBeCloseTo(4.02820355624, 11)
    expect(result.peaks[1].probability).toBeCloseTo(0.000115, 12)
  })

  it('returns a unit-probability peak for an entirely fixed isotope composition', () => {
    const result = success(calculateIsotopeDistribution(known({}, [
      { element: 'C', massNumber: 13, count: 2 }, { element: 'H', massNumber: 2, count: 6 },
    ])))
    expect(result.peaks).toEqual([{ mass: 2 * 13.00335483507 + 6 * 2.01410177812, probability: 1, relativeIntensity: 100 }])
  })

  it('supports monoisotopic elements without synthetic extra peaks', () => {
    const result = success(calculateIsotopeDistribution(known({ F: 3, P: 1 })))
    expect(result.peaks).toEqual([{ mass: 3 * 18.99840316273 + 30.97376199842, probability: 1, relativeIntensity: 100 }])
  })
})

describe('merging, cutoff and determinism', () => {
  it('uses an anchored absolute mass tolerance and probability-weighted centroid without chaining', () => {
    const data: IsotopeTable = { X: [
      { massNumber: 1, mass: 1, abundance: 0.4 },
      { massNumber: 2, mass: 1.00000075, abundance: 0.3 },
      { massNumber: 3, mass: 1.0000015, abundance: 0.3 },
    ] }
    const result = success(calculateIsotopeDistribution(known({ X: 1 }), {}, data))
    expect(result.peaks).toHaveLength(2)
    expect(result.peaks[0].mass).toBeCloseTo((1 * 0.4 + 1.00000075 * 0.3) / 0.7, 13)
    expect(result.peaks[0].probability).toBeCloseTo(0.7, 14)
    expect(result.peaks[1].mass).toBe(1.0000015)
    expect(success(calculateIsotopeDistribution(known({ X: 1 }), { mergeToleranceDa: 0 }, data)).peaks).toHaveLength(3)
  })

  it('merges before applying the final relative-intensity cutoff', () => {
    const data: IsotopeTable = { X: [
      { massNumber: 1, mass: 1, abundance: 0.99 },
      { massNumber: 2, mass: 2, abundance: 0.005 },
      { massNumber: 3, mass: 2.0000005, abundance: 0.005 },
    ] }
    const result = success(calculateIsotopeDistribution(known({ X: 1 }), { minRelativeIntensity: 1 }, data))
    expect(result.peaks).toHaveLength(2)
    expect(result.peaks[1].probability).toBeCloseTo(0.01, 14)
  })

  it('does not prune low individual abundance before its multiplicity can make a peak significant', () => {
    const data: IsotopeTable = { X: [
      { massNumber: 1, mass: 1, abundance: 0.99999 },
      { massNumber: 2, mass: 2, abundance: 0.00001 },
    ] }
    const result = success(calculateIsotopeDistribution(known({ X: 100 }), { minRelativeIntensity: 0.01 }, data))
    expect(result.peaks).toHaveLength(2)
    expect(result.peaks[1].relativeIntensity).toBeCloseTo(100 * 0.00001 / 0.99999 * 100, 10)
  })

  it('reports omitted probability without renormalizing retained probability to one', () => {
    const full = success(calculateIsotopeDistribution(known({ C: 6, H: 6 }), { minRelativeIntensity: 0 }))
    const baseOnly = success(calculateIsotopeDistribution(known({ C: 6, H: 6 }), { minRelativeIntensity: 100 }))
    expect(baseOnly.peaks).toEqual([full.peaks[0]])
    expect(baseOnly.retainedProbability).toBeCloseTo(full.peaks[0].probability, 12)
    expect(baseOnly.omittedProbability).toBeCloseTo(1 - full.peaks[0].probability, 12)
  })

  it('preserves frozen inputs and data, has no shared result cache, and ignores element insertion order', () => {
    const input = Object.freeze({ kind: 'known' as const, charge: 0, elements: Object.freeze({ Cl: 2, C: 1, H: 2 }),
      fixedIsotopes: Object.freeze([Object.freeze({ element: 'C', massNumber: 13, count: 1 })]) })
    const before = JSON.stringify(input)
    const first = success(calculateIsotopeDistribution(input))
    const second = success(calculateIsotopeDistribution(input))
    expect(second).toEqual(first)
    expect(calculateIsotopeDistribution(known({ H: 2, C: 1, Cl: 2 }, input.fixedIsotopes))).toEqual(first)
    first.peaks[0].mass = 0
    expect(success(calculateIsotopeDistribution(input))).toEqual(second)
    expect(JSON.stringify(input)).toBe(before)
    expect(Object.isFrozen(NATURAL_ISOTOPES.C[0])).toBe(true)
  })

  it('normalizes only small input abundance rounding errors', () => {
    const data: IsotopeTable = { X: [{ massNumber: 1, mass: 1, abundance: 0.9999999 }] }
    expect(success(calculateIsotopeDistribution(known({ X: 2 }), {}, data)).peaks).toEqual([
      { mass: 2, probability: 1, relativeIntensity: 100 },
    ])
  })

  it('ignores zero-count placeholders before resolving isotope data', () => {
    const expected = calculateIsotopeDistribution(known({ C: 1 }))
    expect(calculateIsotopeDistribution(known({ C: 1, Xe: 0 }, [
      { element: 'C', massNumber: 14, count: 0 },
      { element: 'Xe', massNumber: 129, count: 0 },
    ]))).toEqual(expected)
    expect(calculateIsotopeDistribution(known({ Xe: 0 }, [{ element: 'C', massNumber: 14, count: 0 }])).status)
      .toBe('empty-composition')
  })

  it('supports supplied zero-abundance isotopes only when explicitly fixed', () => {
    const data: IsotopeTable = { X: [
      { massNumber: 1, mass: 1, abundance: 1 }, { massNumber: 2, mass: 2, abundance: 0 },
    ] }
    const result = success(calculateIsotopeDistribution(known({ X: 1 }, [{ element: 'X', massNumber: 2, count: 1 }]), {}, data))
    expect(result.peaks).toEqual([{ mass: 3, probability: 1, relativeIntensity: 100 }])
  })
})

describe('distinguishable failures and preflight limits', () => {
  it('distinguishes empty, query, unknown, charged and missing data inputs', () => {
    expect(calculateIsotopeDistribution(known({})).status).toBe('empty-composition')
    expect(calculateIsotopeDistribution(known({ C: 0 })).status).toBe('empty-composition')
    expect(calculateIsotopeDistribution({ kind: 'unknown', reason: 'query atom' })).toEqual({ status: 'unknown-composition', detail: 'query atom' })
    expect(calculateIsotopeDistribution(known({ '*': 1 })).status).toBe('unknown-composition')
    expect(calculateIsotopeDistribution({ kind: 'known', charge: 1, elements: { N: 1, H: 4 } }).status).toBe('non-neutral')
    expect(calculateIsotopeDistribution({ kind: 'known', charge: NaN, elements: { N: 1 } }).status).toBe('unknown-composition')
    expect(calculateIsotopeDistribution(known({ Xe: 1 })).status).toBe('missing-isotope-data')
    expect(calculateIsotopeDistribution(known({ C: 1, Xe: 1 })).status).toBe('missing-isotope-data')
    expect(calculateIsotopeDistribution(known({}, [{ element: 'C', massNumber: 14, count: 1 }])).status).toBe('missing-isotope-data')
  })

  it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid counts: %s', (count) => {
    expect(calculateIsotopeDistribution(known({ C: count })).status).toBe('invalid-count')
    expect(calculateIsotopeDistribution(known({}, [{ element: 'C', massNumber: 13, count }])).status).toBe('invalid-count')
  })

  it.each([0, -1, 1.5, NaN])('rejects invalid isotope mass numbers: %s', (massNumber) => {
    expect(calculateIsotopeDistribution(known({}, [{ element: 'C', massNumber, count: 1 }])).status).toBe('invalid-count')
  })

  it.each([
    { mergeToleranceDa: -1 }, { mergeToleranceDa: NaN }, { mergeToleranceDa: 0.11 },
    { minRelativeIntensity: -1 }, { minRelativeIntensity: Infinity }, { minRelativeIntensity: 100.01 },
  ])('rejects invalid numerical options: %j', (options) => {
    expect(calculateIsotopeDistribution(known({ C: 1 }), options).status).toBe('invalid-options')
  })

  it.each([
    [{ massNumber: 1, mass: 1, abundance: 0.5 }],
    [{ massNumber: 1, mass: NaN, abundance: 1 }],
    [{ massNumber: 1, mass: -1, abundance: 1 }],
    [{ massNumber: 1, mass: 1, abundance: -1 }],
    [{ massNumber: 1, mass: 1, abundance: NaN }],
    [{ massNumber: 0, mass: 1, abundance: 1 }],
    [{ massNumber: 1, mass: 1, abundance: 0.5 }, { massNumber: 1, mass: 2, abundance: 0.5 }],
  ])('rejects malformed isotope data rather than silently completing it: %j', (...isotopes) => {
    expect(calculateIsotopeDistribution(known({ X: 1 }), {}, { X: isotopes }).status).toBe('invalid-isotope-data')
  })

  it('rejects an atom-count overflow including fixed atoms', () => {
    expect(calculateIsotopeDistribution(known({ C: ISOTOPE_DISTRIBUTION_LIMITS.maxAtoms + 1 })).status).toBe('limit-exceeded')
    expect(calculateIsotopeDistribution(known({ C: 10_000 }, [{ element: 'H', massNumber: 2, count: 1 }])).status).toBe('limit-exceeded')
    expect(success(calculateIsotopeDistribution(known({ F: 10_000 }))).peaks).toHaveLength(1)
  })

  it('rejects combinatorial growth before any exponential probability evaluation', () => {
    const exp = vi.spyOn(Math, 'exp')
    try {
      const result = calculateIsotopeDistribution(known({ C: 100, H: 202, O: 20 }))
      expect(result.status).toBe('limit-exceeded')
      expect(exp).not.toHaveBeenCalled()
    } finally { exp.mockRestore() }
  })

  it('rejects the operation budget even when the final state count fits', () => {
    const data: IsotopeTable = { X: Array.from({ length: 16 }, (_, i) => ({ massNumber: i + 1, mass: i + 1, abundance: 1 / 16 })) }
    const exp = vi.spyOn(Math, 'exp')
    try {
      const result = calculateIsotopeDistribution(known({ X: 7 }), {}, data)
      expect(result.status).toBe('limit-exceeded')
      expect(result).toMatchObject({ detail: expect.stringContaining('operations') })
      expect(exp).not.toHaveBeenCalled()
    } finally { exp.mockRestore() }
  })

  it('computes a larger input reproducibly, without timing-based pass/fail criteria', () => {
    const input = known({ C: 100, H: 202 })
    const before = JSON.stringify(input)
    const start = performance.now()
    const result = success(calculateIsotopeDistribution(input))
    const elapsedMs = performance.now() - start
    expect(result.combinations).toBe(20_503)
    expect(result.retainedProbability).toBeGreaterThan(0.999)
    expect(result.peaks.every((peak, i) => Number.isFinite(peak.mass) && Number.isFinite(peak.relativeIntensity)
      && peak.probability > 0 && (i === 0 || peak.mass > result.peaks[i - 1].mass))).toBe(true)
    expect(Math.max(...result.peaks.map((peak) => peak.relativeIntensity))).toBe(100)
    expect(result.peaks[0].relativeIntensity).toBeLessThan(100)
    expect(calculateIsotopeDistribution(input)).toEqual(result)
    expect(JSON.stringify(input)).toBe(before)
    console.info(JSON.stringify({ sample: 'C100H202', elapsedMs, combinations: result.combinations,
      displayedPeaks: result.peaks.length, retainedProbability: result.retainedProbability }))
  })
})

describe('offline data provenance and coverage', () => {
  it('ships only the declared complete natural-isotope subsets with attribution', () => {
    expect(Object.keys(NATURAL_ISOTOPES).sort()).toEqual(['B', 'Br', 'C', 'Cl', 'F', 'H', 'I', 'N', 'O', 'P', 'S', 'Si'])
    expect(ISOTOPE_DATA_SOURCE.sourceUpdate).toBe('January 2015')
    expect(ISOTOPE_DATA_SOURCE.licenseUrl).toBe('https://www.nist.gov/open/license')
    expect(ISOTOPE_DATA_NOTICE).toContain('royalty-free basis throughout the world')
    for (const [element, isotopes] of Object.entries(NATURAL_ISOTOPES)) {
      expect(isotopes.reduce((sum, isotope) => sum + isotope.abundance, 0)).toBeCloseTo(1, 12)
      const result = success(calculateIsotopeDistribution(known({ [element]: 1 }), { minRelativeIntensity: 0 }))
      expect(result.peaks).toHaveLength(isotopes.length)
      expect(result.retainedProbability).toBeCloseTo(1, 12)
    }
  })
})
