import type { IsotopeTable } from './isotopeDistribution'

export const ISOTOPE_DATA_SOURCE = Object.freeze({
  title: 'NIST Atomic Weights and Isotopic Compositions with Relative Atomic Masses',
  authors: 'J. S. Coursey, D. J. Schwab, J. J. Tsai, R. A. Dragoset',
  source: 'https://www.nist.gov/pml/atomic-weights-and-isotopic-compositions-relative-atomic-masses',
  table: 'https://physics.nist.gov/cgi-bin/Compositions/stand_alone.pl?ele=&all=all&ascii=ascii2&isotype=all',
  sourceUpdate: 'January 2015',
  accessed: '2026-12-05',
  massReference: 'Wang et al., The AME2012 Atomic Mass Evaluation, doi:10.1088/1674-1137/36/12/003',
  abundanceReference: 'Berglund and Wieser, Isotopic Compositions of the Elements 2009, doi:10.1351/PAC-REP-10-06-02',
  massUnit: 'Da (u); numerical values of relative atomic masses on the carbon-12 = 12 scale',
  abundanceDefinition: 'Representative terrestrial isotope amount fractions, not intensity percentages or sample-specific enrichment',
  scope: 'H, B, C, N, O, F, Si, P, S, Cl, Br, I; only isotopes with a published nonzero representative abundance',
  modifications: '2026-12-05: selected 12 elements; omitted uncertainty annotations and atomic weights; mapped D to H-2; no central values changed',
  license: 'NIST non-SRD data terms; retain acknowledgment, disclaimer and modification notice',
  licenseUrl: 'https://www.nist.gov/open/license',
  catalogLicense: 'https://catalog.data.gov/dataset/nist-atomic-weights-and-isotopic-compositions-with-relative-atomic-masses',
  classification: 'https://www.nist.gov/srd/related-data-products-and-links/curated-data-collections',
})

export const ISOTOPE_DATA_NOTICE = `This data/work was created by employees of the National Institute of Standards and Technology (NIST), an agency of the Federal Government. Pursuant to title 17 United States Code Section 105, works of NIST employees are not subject to copyright protection in the United States. This data/work may be subject to foreign copyright.

The data/work is provided by NIST as a public service and is expressly provided “AS IS.” NIST MAKES NO WARRANTY OF ANY KIND, EXPRESS, IMPLIED OR STATUTORY, INCLUDING, WITHOUT LIMITATION, THE IMPLIED WARRANTY OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT AND DATA ACCURACY. NIST does not warrant or make any representations regarding the use of the data or the results thereof, including but not limited to the correctness, accuracy, reliability or usefulness of the data. NIST SHALL NOT BE LIABLE AND YOU HEREBY RELEASE NIST FROM LIABILITY FOR ANY INDIRECT, CONSEQUENTIAL, SPECIAL, OR INCIDENTAL DAMAGES (INCLUDING DAMAGES FOR LOSS OF BUSINESS PROFITS, BUSINESS INTERRUPTION, LOSS OF BUSINESS INFORMATION, AND THE LIKE), WHETHER ARISING IN TORT, CONTRACT, OR OTHERWISE, ARISING FROM OR RELATING TO THE DATA (OR THE USE OF OR INABILITY TO USE THIS DATA), EVEN IF NIST HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.

To the extent that NIST may hold copyright in countries other than the United States, you are hereby granted the non-exclusive irrevocable and unconditional right to print, publish, prepare derivative works and distribute the NIST data, in any medium, or authorize others to do so on your behalf, on a royalty-free basis throughout the world.

You may improve, modify, and create derivative works of the data or any portion of the data, and you may copy and distribute such modifications or works. Modified works should carry a notice stating that you changed the data and should note the date and nature of any such change. Please explicitly acknowledge the National Institute of Standards and Technology as the source of the data: Data citation recommendations are provided at https://www.nist.gov/open/license.

Permission to use this data is contingent upon your acceptance of the terms of this agreement and upon your providing appropriate acknowledgments of NIST’s creation of the data/work.`

const isotopes: IsotopeTable = {
  H: [
    { massNumber: 1, mass: 1.00782503223, abundance: 0.999885 },
    { massNumber: 2, mass: 2.01410177812, abundance: 0.000115 },
  ],
  B: [
    { massNumber: 10, mass: 10.01293695, abundance: 0.199 },
    { massNumber: 11, mass: 11.00930536, abundance: 0.801 },
  ],
  C: [
    { massNumber: 12, mass: 12, abundance: 0.9893 },
    { massNumber: 13, mass: 13.00335483507, abundance: 0.0107 },
  ],
  N: [
    { massNumber: 14, mass: 14.00307400443, abundance: 0.99636 },
    { massNumber: 15, mass: 15.00010889888, abundance: 0.00364 },
  ],
  O: [
    { massNumber: 16, mass: 15.99491461957, abundance: 0.99757 },
    { massNumber: 17, mass: 16.99913175650, abundance: 0.00038 },
    { massNumber: 18, mass: 17.99915961286, abundance: 0.00205 },
  ],
  F: [{ massNumber: 19, mass: 18.99840316273, abundance: 1 }],
  Si: [
    { massNumber: 28, mass: 27.97692653465, abundance: 0.92223 },
    { massNumber: 29, mass: 28.97649466490, abundance: 0.04685 },
    { massNumber: 30, mass: 29.973770136, abundance: 0.03092 },
  ],
  P: [{ massNumber: 31, mass: 30.97376199842, abundance: 1 }],
  S: [
    { massNumber: 32, mass: 31.9720711744, abundance: 0.9499 },
    { massNumber: 33, mass: 32.9714589098, abundance: 0.0075 },
    { massNumber: 34, mass: 33.967867004, abundance: 0.0425 },
    { massNumber: 36, mass: 35.96708071, abundance: 0.0001 },
  ],
  Cl: [
    { massNumber: 35, mass: 34.968852682, abundance: 0.7576 },
    { massNumber: 37, mass: 36.965902602, abundance: 0.2424 },
  ],
  Br: [
    { massNumber: 79, mass: 78.9183376, abundance: 0.5069 },
    { massNumber: 81, mass: 80.9162897, abundance: 0.4931 },
  ],
  I: [{ massNumber: 127, mass: 126.9044719, abundance: 1 }],
}

for (const entries of Object.values(isotopes)) {
  for (const isotope of entries) Object.freeze(isotope)
  Object.freeze(entries)
}
export const NATURAL_ISOTOPES: IsotopeTable = Object.freeze(isotopes)
