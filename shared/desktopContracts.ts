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
