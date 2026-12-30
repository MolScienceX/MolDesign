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
import volumetricFlask from '../../assets/equipment/volumetric-flask.svg?raw'
import flatBottomFlask from '../../assets/equipment/flat-bottom-flask.svg?raw'
import twoNeckFlask from '../../assets/equipment/two-neck-flask.svg?raw'
import dropper from '../../assets/equipment/dropper.svg?raw'
import watchGlass from '../../assets/equipment/watch-glass.svg?raw'
import evaporatingDish from '../../assets/equipment/evaporating-dish.svg?raw'
import retortStand from '../../assets/equipment/retort-stand.svg?raw'
import utilityClamp from '../../assets/equipment/utility-clamp.svg?raw'
import ringClamp from '../../assets/equipment/ring-clamp.svg?raw'
import bosshead from '../../assets/equipment/bosshead.svg?raw'
import testTubeRack from '../../assets/equipment/test-tube-rack.svg?raw'
import tripod from '../../assets/equipment/tripod.svg?raw'
import spiritLamp from '../../assets/equipment/spirit-lamp.svg?raw'
import wireGauze from '../../assets/equipment/wire-gauze.svg?raw'
import thermometer from '../../assets/equipment/thermometer.svg?raw'
import glassRod from '../../assets/equipment/glass-rod.svg?raw'
import burette from '../../assets/equipment/burette.svg?raw'
import buretteClamp from '../../assets/equipment/burette-clamp.svg?raw'
import buchnerFunnel from '../../assets/equipment/buchner-funnel.svg?raw'
import filterFlask from '../../assets/equipment/filter-flask.svg?raw'
import chromatographyColumn from '../../assets/equipment/chromatography-column.svg?raw'
import washBottle from '../../assets/equipment/wash-bottle.svg?raw'
import volumetricPipette from '../../assets/equipment/volumetric-pipette.svg?raw'
import graduatedPipette from '../../assets/equipment/graduated-pipette.svg?raw'
import micropipette from '../../assets/equipment/micropipette.svg?raw'
import nmrTube from '../../assets/equipment/nmr-tube.svg?raw'
import cuvette from '../../assets/equipment/cuvette.svg?raw'
import petriDish from '../../assets/equipment/petri-dish.svg?raw'
import sampleVial from '../../assets/equipment/sample-vial.svg?raw'
import centrifugeTube from '../../assets/equipment/centrifuge-tube.svg?raw'
import dryingTube from '../../assets/equipment/drying-tube.svg?raw'
import gasJar from '../../assets/equipment/gas-jar.svg?raw'
import gasWashBottle from '../../assets/equipment/gas-wash-bottle.svg?raw'
import desiccator from '../../assets/equipment/desiccator.svg?raw'
import crucible from '../../assets/equipment/crucible.svg?raw'
import mortarPestle from '../../assets/equipment/mortar-pestle.svg?raw'
import heatingMantle from '../../assets/equipment/heating-mantle.svg?raw'
import stirBar from '../../assets/equipment/stir-bar.svg?raw'
import waterBath from '../../assets/equipment/water-bath.svg?raw'
import electronicBalance from '../../assets/equipment/electronic-balance.svg?raw'
import syringe from '../../assets/equipment/syringe.svg?raw'
import spatula from '../../assets/equipment/spatula.svg?raw'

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
  'volumetric-flask': innerSvg(volumetricFlask),
  'flat-bottom-flask': innerSvg(flatBottomFlask),
  'two-neck-flask': innerSvg(twoNeckFlask),
  'dropper': innerSvg(dropper),
  'watch-glass': innerSvg(watchGlass),
  'evaporating-dish': innerSvg(evaporatingDish),
  'retort-stand': innerSvg(retortStand),
  'utility-clamp': innerSvg(utilityClamp),
  'ring-clamp': innerSvg(ringClamp),
  'bosshead': innerSvg(bosshead),
  'test-tube-rack': innerSvg(testTubeRack),
  'tripod': innerSvg(tripod),
  'spirit-lamp': innerSvg(spiritLamp),
  'wire-gauze': innerSvg(wireGauze),
  'thermometer': innerSvg(thermometer),
  'glass-rod': innerSvg(glassRod),
  'burette': innerSvg(burette),
  'burette-clamp': innerSvg(buretteClamp),
  'buchner-funnel': innerSvg(buchnerFunnel),
  'filter-flask': innerSvg(filterFlask),
  'chromatography-column': innerSvg(chromatographyColumn),
  'wash-bottle': innerSvg(washBottle),
  'volumetric-pipette': innerSvg(volumetricPipette),
  'graduated-pipette': innerSvg(graduatedPipette),
  'micropipette': innerSvg(micropipette),
  'nmr-tube': innerSvg(nmrTube),
  'cuvette': innerSvg(cuvette),
  'petri-dish': innerSvg(petriDish),
  'sample-vial': innerSvg(sampleVial),
  'centrifuge-tube': innerSvg(centrifugeTube),
  'drying-tube': innerSvg(dryingTube),
  'gas-jar': innerSvg(gasJar),
  'gas-wash-bottle': innerSvg(gasWashBottle),
  'desiccator': innerSvg(desiccator),
  'crucible': innerSvg(crucible),
  'mortar-pestle': innerSvg(mortarPestle),
  'heating-mantle': innerSvg(heatingMantle),
  'stir-bar': innerSvg(stirBar),
  'water-bath': innerSvg(waterBath),
  'electronic-balance': innerSvg(electronicBalance),
  'syringe': innerSvg(syringe),
  'spatula': innerSvg(spatula),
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
