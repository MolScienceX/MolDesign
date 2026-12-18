import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ISOTOPE_DATA_NOTICE, ISOTOPE_DATA_SOURCE } from '../../packages/core/src/services/check/isotopeData'

const noticePath = fileURLToPath(new URL('../../packages/core/src/public/isotope-data/NIST-ISOTOPE-DATA-NOTICE.txt', import.meta.url))
const notice = readFileSync(noticePath, 'utf8')

describe('offline isotope data distribution notice', () => {
  it('retains the complete sealed NIST license and disclaimer verbatim', () => {
    expect(notice).toContain(ISOTOPE_DATA_NOTICE)
    expect(notice.split(ISOTOPE_DATA_NOTICE)).toHaveLength(2)
  })

  it('includes every sealed source, date, scope, modification and license metadata value', () => {
    for (const value of Object.values(ISOTOPE_DATA_SOURCE)) expect(notice).toContain(value)
  })
})
