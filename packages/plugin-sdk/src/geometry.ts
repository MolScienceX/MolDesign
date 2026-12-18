/** All atom references in a conformer and bond use the same binding's stable keys. */
export interface MoleculeBinding {
  algorithm: 'ket-molecule-v1'
  moleculeRef: string
  atomIds: string[]
  sha256: string
}
export interface MolecularSource {
  binding: MoleculeBinding
  atoms: { id: string; element: string; xy: [number, number]; formalCharge: number; isotope?: number }[]
  bonds: { from: string; to: string; order: number; stereo?: number }[]
}
export interface Conformer {
  /** Identifies the exact source and ordered atom mapping used to construct these coordinates. */
  binding: MoleculeBinding
  id: string
  unit: 'angstrom' | 'bohr'
  coordinates: { atomId: string; xyz: [number, number, number] }[]
}
export interface CalculationInput {
  charge: number
  multiplicity: number
  method?: string
  basis?: string
}
export interface GeometryExportInput {
  source: MolecularSource
  conformer: Conformer
  calculation: CalculationInput
}
/** Backend format and extension are selected from a registered contribution by the host. */
export interface GeometryExportResult { text: string }
