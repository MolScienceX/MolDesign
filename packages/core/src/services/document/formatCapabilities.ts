import type { ChemicalExportFormat } from './chemicalFormats'

export interface FormatCapability {
  texts: boolean
  images: boolean
  simpleObjects: boolean
  multitailArrows: boolean
  reactionArrows: boolean
  coordinates: boolean
}

/** 未经往返实测的能力按不支持处理。 */
export const FORMAT_CAPABILITIES: Record<ChemicalExportFormat, FormatCapability> = {
  'mol-v2000': { texts: false, images: false, simpleObjects: false, multitailArrows: false, reactionArrows: false, coordinates: true },
  'mol-v3000': { texts: false, images: false, simpleObjects: false, multitailArrows: false, reactionArrows: false, coordinates: true },
  rxn: { texts: false, images: false, simpleObjects: false, multitailArrows: false, reactionArrows: true, coordinates: true },
  sdf: { texts: false, images: false, simpleObjects: false, multitailArrows: false, reactionArrows: false, coordinates: true },
  smiles: { texts: false, images: false, simpleObjects: false, multitailArrows: false, reactionArrows: false, coordinates: false },
  cdxml: { texts: true, images: false, simpleObjects: true, multitailArrows: false, reactionArrows: true, coordinates: true },
  cdx: { texts: true, images: false, simpleObjects: true, multitailArrows: false, reactionArrows: true, coordinates: true },
}
