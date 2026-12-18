import type { EquipmentKind } from './graphics'
import beaker from '../../assets/equipment/beaker.svg?raw'
import erlenmeyerFlask from '../../assets/equipment/erlenmeyer-flask.svg?raw'
import roundBottomFlask from '../../assets/equipment/round-bottom-flask.svg?raw'
import testTube from '../../assets/equipment/test-tube.svg?raw'
import graduatedCylinder from '../../assets/equipment/graduated-cylinder.svg?raw'
import funnel from '../../assets/equipment/funnel.svg?raw'
import condenser from '../../assets/equipment/condenser.svg?raw'
import hotplate from '../../assets/equipment/hotplate.svg?raw'
import separatoryFunnel from '../../assets/equipment/separatory-funnel.svg?raw'
import droppingFunnel from '../../assets/equipment/dropping-funnel.svg?raw'
import threeNeckFlask from '../../assets/equipment/three-neck-flask.svg?raw'
import distillationHead from '../../assets/equipment/distillation-head.svg?raw'

function innerSvg(svg: string): string {
  return svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'))
}

export const SOURCE_EQUIPMENT_MARKUP: Record<EquipmentKind, string> = {
  'beaker': innerSvg(beaker),
  'erlenmeyer-flask': innerSvg(erlenmeyerFlask),
  'round-bottom-flask': innerSvg(roundBottomFlask),
  'test-tube': innerSvg(testTube),
  'graduated-cylinder': innerSvg(graduatedCylinder),
  'funnel': innerSvg(funnel),
  'condenser': innerSvg(condenser),
  'hotplate': innerSvg(hotplate),
  'separatory-funnel': innerSvg(separatoryFunnel),
  'dropping-funnel': innerSvg(droppingFunnel),
  'three-neck-flask': innerSvg(threeNeckFlask),
  'distillation-head': innerSvg(distillationHead),
}

/** A document can contain several copies of an asset with the same local paint-server IDs. */
export function scopedEquipmentMarkup(markup: string, prefix: string): string {
  const root = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml').documentElement
  const ids = new Map<string, string>()
  for (const node of root.querySelectorAll('[id]')) {
    const id = node.id
    const scoped = `${prefix}-${id}`
    const type = node.getAttribute('data-joint-type')
    if (type) {
      node.setAttribute('data-equipment-joint', id)
      node.setAttribute('data-equipment-joint-type', type)
      node.setAttribute('data-equipment-joint-gender', node.getAttribute('data-joint-gender')!)
    }
    ids.set(id, scoped)
    node.setAttribute('id', scoped)
  }
  for (const node of root.querySelectorAll('*')) {
    for (const attribute of [...node.attributes]) {
      const value = attribute.value.replace(/url\(#([^)]+)\)/g, (original, id: string) => {
        const scoped = ids.get(id)
        return scoped ? `url(#${scoped})` : original
      })
      if (value !== attribute.value) node.setAttribute(attribute.name, value)
    }
  }
  return root.innerHTML
}
