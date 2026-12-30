export interface DialogFilter {
  name: string
  extensions: string[]
}

export interface OpenedFile {
  path: string
  content: string
  encoding?: 'base64'
}

export interface SaveSelection {
  path: string
  formatIndex: number
}

export interface OfficeCopyRequest {
  CdxBase64?: string
  Cdxml?: string
  Ket?: string
  OleKet?: string
  Mol?: string
  Rxn?: string
  Smiles?: string
  Sdf?: string
  Svg?: string
}

export interface OfficeInsertRequest {
  host: 'word' | 'powerpoint'
  documentPath: string
  moleculePath: string
}

/** Host-only temporary output. Keys are namespaced by the sending window. */
export type TemporaryNmr = (key: string, action: 'keep' | 'take' | 'discard', content?: string, until?: number) => Promise<string | null>

export type OfficialPackage = import('./officialState').PackageService
