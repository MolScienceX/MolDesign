import { useId, useMemo } from 'react'
import { scopedEquipmentMarkup } from '../services/document/equipmentSource'

/** Only bundled SVGs from the equipment catalog may be rendered here. */
export function EquipmentArtwork({ markup }: { markup: string }) {
  const id = useId()
  const html = useMemo(() => ({ __html: scopedEquipmentMarkup(markup, 'canvas-equipment-' + id) }), [id, markup])
  return <g dangerouslySetInnerHTML={html} />
}
