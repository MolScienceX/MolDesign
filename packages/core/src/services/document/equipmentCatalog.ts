import type { EquipmentKind } from './graphics'
import { SOURCE_EQUIPMENT_MARKUP } from './equipmentSource'

export interface EquipmentJointDefinition {
  id: string
  type: string
  gender: 'male' | 'female'
  /** local viewBox coordinates (same units as the SVG asset). */
  x: number
  y: number
  /** outward normal in local viewBox coordinates. */
  dx: number
  dy: number
  acceptRadius: number
  acceptAngleDeg: number
  mates?: string[]
}

export interface EquipmentDefinition {
  kind: EquipmentKind
  labelKey: string
  viewWidth: number
  viewHeight: number
  /** 100 local SVG units = 1 Ketcher model unit; see transform convention below. */
  modelWidth: number
  modelHeight: number
  /** The same vector artwork is used for the palette, canvas and export. */
  sourceMarkup: string
  joints: EquipmentJointDefinition[]
}

const JOINT_24_40_NECK: EquipmentJointDefinition = {
  id: 'joint-24-40-neck', type: '24/40', gender: 'female', x: 120, y: 80, dx: 0, dy: -1,
  acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-bottom'],
}
const JOINT_24_40_BOTTOM: EquipmentJointDefinition = {
  id: 'joint-24-40-bottom', type: '24/40', gender: 'male', x: 140, y: 340, dx: 0, dy: 1,
  acceptRadius: 18, acceptAngleDeg: 15, mates: ['round-bottom-flask:joint-24-40-neck', 'erlenmeyer-flask:joint-24-40-neck', 'separatory-funnel:joint-24-40-top', 'dropping-funnel:joint-24-40-top', 'three-neck-flask:joint-24-40-center'],
}
const JOINT_14_20_TOP: EquipmentJointDefinition = {
  id: 'joint-14-20-top', type: '14/20', gender: 'female', x: 140, y: 34, dx: 0, dy: -1,
  acceptRadius: 12, acceptAngleDeg: 15, mates: ['thermometer-adapter:joint-14-20'],
}
const JOINT_24_40_SIDE: EquipmentJointDefinition = {
  id: 'joint-24-40-side', type: '24/40', gender: 'male', x: 258, y: 222, dx: 1, dy: 0,
  acceptRadius: 18, acceptAngleDeg: 15, mates: ['condenser:joint-24-40-left', 'condenser:joint-24-40-right'],
}

const definitions: Omit<EquipmentDefinition, 'sourceMarkup'>[] = [
  {
    kind: 'beaker', labelKey: 'equipment.beaker', viewWidth: 180, viewHeight: 190, modelWidth: 1.8, modelHeight: 1.9,
    joints: [],
  },
  {
    kind: 'erlenmeyer-flask', labelKey: 'equipment.erlenmeyerFlask', viewWidth: 190, viewHeight: 230, modelWidth: 1.9, modelHeight: 2.3,
    joints: [{ id: 'joint-24-40-neck', type: '24/40', gender: 'female', x: 95, y: 34, dx: 0, dy: -1, acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-bottom'] }],
  },
  {
    kind: 'round-bottom-flask', labelKey: 'equipment.roundBottomFlask', viewWidth: 240, viewHeight: 320, modelWidth: 2.4, modelHeight: 3.2,
    joints: [JOINT_24_40_NECK],
  },
  {
    kind: 'test-tube', labelKey: 'equipment.testTube', viewWidth: 100, viewHeight: 280, modelWidth: 1.0, modelHeight: 2.8,
    joints: [],
  },
  {
    kind: 'graduated-cylinder', labelKey: 'equipment.graduatedCylinder', viewWidth: 130, viewHeight: 310, modelWidth: 1.3, modelHeight: 3.1,
    joints: [],
  },
  {
    kind: 'funnel', labelKey: 'equipment.funnel', viewWidth: 190, viewHeight: 250, modelWidth: 1.9, modelHeight: 2.5,
    joints: [{ id: 'hose-8', type: 'hose-8', gender: 'male', x: 95, y: 232, dx: 0, dy: 1, acceptRadius: 8, acceptAngleDeg: 15, mates: ['hose-8mm'] }],
  },
  {
    kind: 'condenser', labelKey: 'equipment.condenser', viewWidth: 340, viewHeight: 140, modelWidth: 3.4, modelHeight: 1.4,
    joints: [
      { id: 'joint-24-40-left', type: '24/40', gender: 'female', x: 35, y: 70, dx: -1, dy: 0, acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-side'] },
      { id: 'joint-24-40-right', type: '24/40', gender: 'female', x: 305, y: 70, dx: 1, dy: 0, acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-side', 'flask-adapter:24-40'] },
      { id: 'hose-8-upper', type: 'hose-8', gender: 'male', x: 260, y: 22, dx: 0, dy: -1, acceptRadius: 8, acceptAngleDeg: 15 },
      { id: 'hose-8-lower', type: 'hose-8', gender: 'male', x: 80, y: 118, dx: 0, dy: 1, acceptRadius: 8, acceptAngleDeg: 15 },
    ],
  },
  {
    kind: 'hotplate', labelKey: 'equipment.hotplate', viewWidth: 230, viewHeight: 170, modelWidth: 2.3, modelHeight: 1.7,
    joints: [],
  },
  {
    kind: 'separatory-funnel', labelKey: 'equipment.separatoryFunnel', viewWidth: 190, viewHeight: 310, modelWidth: 1.9, modelHeight: 3.1,
    joints: [
      { id: 'joint-24-40-top', type: '24/40', gender: 'female', x: 95, y: 24, dx: 0, dy: -1, acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-bottom'] },
      { id: 'stopcock-8', type: 'stopcock-8', gender: 'male', x: 95, y: 270, dx: 0, dy: 1, acceptRadius: 8, acceptAngleDeg: 15 },
    ],
  },
  {
    kind: 'dropping-funnel', labelKey: 'equipment.droppingFunnel', viewWidth: 170, viewHeight: 310, modelWidth: 1.7, modelHeight: 3.1,
    joints: [
      { id: 'joint-24-40-top', type: '24/40', gender: 'female', x: 85, y: 24, dx: 0, dy: -1, acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-bottom'] },
      { id: 'stopcock-8', type: 'stopcock-8', gender: 'male', x: 85, y: 280, dx: 0, dy: 1, acceptRadius: 8, acceptAngleDeg: 15 },
    ],
  },
  {
    kind: 'three-neck-flask', labelKey: 'equipment.threeNeckFlask', viewWidth: 270, viewHeight: 320, modelWidth: 2.7, modelHeight: 3.2,
    joints: [
      { id: 'joint-24-40-center', type: '24/40', gender: 'female', x: 135, y: 56, dx: 0, dy: -1, acceptRadius: 18, acceptAngleDeg: 15, mates: ['distillation-head:joint-24-40-bottom'] },
      { id: 'joint-14-20-left', type: '14/20', gender: 'female', x: 54, y: 70, dx: -0.5, dy: -0.866, acceptRadius: 12, acceptAngleDeg: 15, mates: ['thermometer-adapter:joint-14-20', 'dropping-funnel:joint-14-20'] },
      { id: 'joint-14-20-right', type: '14/20', gender: 'female', x: 216, y: 70, dx: 0.5, dy: -0.866, acceptRadius: 12, acceptAngleDeg: 15, mates: ['thermometer-adapter:joint-14-20', 'dropping-funnel:joint-14-20'] },
    ],
  },
  {
    kind: 'distillation-head', labelKey: 'equipment.distillationHead', viewWidth: 280, viewHeight: 380, modelWidth: 2.8, modelHeight: 3.8,
    joints: [JOINT_24_40_BOTTOM, JOINT_14_20_TOP, JOINT_24_40_SIDE],
  },
  {
    kind: 'volumetric-flask', labelKey: 'equipment.volumetricFlask', viewWidth: 160, viewHeight: 290, modelWidth: 1.6, modelHeight: 2.9,
    joints: [],
  },
  {
    kind: 'flat-bottom-flask', labelKey: 'equipment.flatBottomFlask', viewWidth: 200, viewHeight: 245, modelWidth: 2, modelHeight: 2.45,
    joints: [{ ...JOINT_24_40_NECK, x: 100, y: 26 }],
  },
  {
    kind: 'two-neck-flask', labelKey: 'equipment.twoNeckFlask', viewWidth: 230, viewHeight: 265, modelWidth: 2.3, modelHeight: 2.65,
    joints: [{ ...JOINT_24_40_NECK, x: 115, y: 26 }],
  },
  {
    kind: 'dropper', labelKey: 'equipment.dropper', viewWidth: 66, viewHeight: 242, modelWidth: 0.66, modelHeight: 2.42,
    joints: [],
  },
  {
    kind: 'watch-glass', labelKey: 'equipment.watchGlass', viewWidth: 224, viewHeight: 66, modelWidth: 2.24, modelHeight: 0.66,
    joints: [],
  },
  {
    kind: 'evaporating-dish', labelKey: 'equipment.evaporatingDish', viewWidth: 216, viewHeight: 110, modelWidth: 2.16, modelHeight: 1.1,
    joints: [],
  },
  {
    kind: 'retort-stand', labelKey: 'equipment.retortStand', viewWidth: 250, viewHeight: 480, modelWidth: 2.5, modelHeight: 4.8,
    joints: [],
  },
  {
    kind: 'utility-clamp', labelKey: 'equipment.utilityClamp', viewWidth: 240, viewHeight: 102, modelWidth: 2.4, modelHeight: 1.02,
    joints: [],
  },
  {
    kind: 'ring-clamp', labelKey: 'equipment.ringClamp', viewWidth: 240, viewHeight: 80, modelWidth: 2.4, modelHeight: 0.8,
    joints: [],
  },
  {
    kind: 'bosshead', labelKey: 'equipment.bosshead', viewWidth: 110, viewHeight: 112, modelWidth: 1.1, modelHeight: 1.12,
    joints: [],
  },
  {
    kind: 'test-tube-rack', labelKey: 'equipment.testTubeRack', viewWidth: 320, viewHeight: 158, modelWidth: 3.2, modelHeight: 1.58,
    joints: [],
  },
  {
    kind: 'tripod', labelKey: 'equipment.tripod', viewWidth: 202, viewHeight: 205, modelWidth: 2.02, modelHeight: 2.05,
    joints: [],
  },
  {
    kind: 'spirit-lamp', labelKey: 'equipment.spiritLamp', viewWidth: 165, viewHeight: 166, modelWidth: 1.65, modelHeight: 1.66,
    joints: [],
  },
  {
    kind: 'wire-gauze', labelKey: 'equipment.wireGauze', viewWidth: 200, viewHeight: 78, modelWidth: 2, modelHeight: 0.78,
    joints: [],
  },
  {
    kind: 'thermometer', labelKey: 'equipment.thermometer', viewWidth: 46, viewHeight: 334, modelWidth: 0.46, modelHeight: 3.34,
    joints: [],
  },
  {
    kind: 'glass-rod', labelKey: 'equipment.glassRod', viewWidth: 38, viewHeight: 263, modelWidth: 0.38, modelHeight: 2.63,
    joints: [],
  },
  {
    kind: 'burette', labelKey: 'equipment.burette', viewWidth: 83, viewHeight: 495, modelWidth: 0.83, modelHeight: 4.95,
    joints: [],
  },
  {
    kind: 'burette-clamp', labelKey: 'equipment.buretteClamp', viewWidth: 280, viewHeight: 110, modelWidth: 2.8, modelHeight: 1.1,
    joints: [],
  },
  {
    kind: 'buchner-funnel', labelKey: 'equipment.buchnerFunnel', viewWidth: 172, viewHeight: 215, modelWidth: 1.72, modelHeight: 2.15,
    joints: [],
  },
  {
    kind: 'filter-flask', labelKey: 'equipment.filterFlask', viewWidth: 220, viewHeight: 236, modelWidth: 2.2, modelHeight: 2.36,
    joints: [],
  },
  {
    kind: 'chromatography-column', labelKey: 'equipment.chromatographyColumn', viewWidth: 104, viewHeight: 420, modelWidth: 1.04, modelHeight: 4.2,
    joints: [],
  },
  {
    kind: 'wash-bottle', labelKey: 'equipment.washBottle', viewWidth: 190, viewHeight: 245, modelWidth: 1.9, modelHeight: 2.45,
    joints: [],
  },
  {
    kind: 'volumetric-pipette', labelKey: 'equipment.volumetricPipette', viewWidth: 62, viewHeight: 400, modelWidth: 0.62, modelHeight: 4,
    joints: [],
  },
  {
    kind: 'graduated-pipette', labelKey: 'equipment.graduatedPipette', viewWidth: 54, viewHeight: 406, modelWidth: 0.54, modelHeight: 4.06,
    joints: [],
  },
  {
    kind: 'micropipette', labelKey: 'equipment.micropipette', viewWidth: 100, viewHeight: 344, modelWidth: 1, modelHeight: 3.44,
    joints: [],
  },
  {
    kind: 'nmr-tube', labelKey: 'equipment.nmrTube', viewWidth: 46, viewHeight: 352, modelWidth: 0.46, modelHeight: 3.52,
    joints: [],
  },
  {
    kind: 'cuvette', labelKey: 'equipment.cuvette', viewWidth: 96, viewHeight: 210, modelWidth: 0.96, modelHeight: 2.1,
    joints: [],
  },
  {
    kind: 'petri-dish', labelKey: 'equipment.petriDish', viewWidth: 240, viewHeight: 102, modelWidth: 2.4, modelHeight: 1.02,
    joints: [],
  },
  {
    kind: 'sample-vial', labelKey: 'equipment.sampleVial', viewWidth: 108, viewHeight: 172, modelWidth: 1.08, modelHeight: 1.72,
    joints: [],
  },
  {
    kind: 'centrifuge-tube', labelKey: 'equipment.centrifugeTube', viewWidth: 110, viewHeight: 247, modelWidth: 1.1, modelHeight: 2.47,
    joints: [],
  },
  {
    kind: 'drying-tube', labelKey: 'equipment.dryingTube', viewWidth: 295, viewHeight: 82, modelWidth: 2.95, modelHeight: 0.82,
    joints: [],
  },
  {
    kind: 'gas-jar', labelKey: 'equipment.gasJar', viewWidth: 154, viewHeight: 236, modelWidth: 1.54, modelHeight: 2.36,
    joints: [],
  },
  {
    kind: 'gas-wash-bottle', labelKey: 'equipment.gasWashBottle', viewWidth: 180, viewHeight: 262, modelWidth: 1.8, modelHeight: 2.62,
    joints: [],
  },
  {
    kind: 'desiccator', labelKey: 'equipment.desiccator', viewWidth: 255, viewHeight: 228, modelWidth: 2.55, modelHeight: 2.28,
    joints: [],
  },
  {
    kind: 'crucible', labelKey: 'equipment.crucible', viewWidth: 148, viewHeight: 154, modelWidth: 1.48, modelHeight: 1.54,
    joints: [],
  },
  {
    kind: 'mortar-pestle', labelKey: 'equipment.mortarPestle', viewWidth: 232, viewHeight: 185, modelWidth: 2.32, modelHeight: 1.85,
    joints: [],
  },
  {
    kind: 'heating-mantle', labelKey: 'equipment.heatingMantle', viewWidth: 236, viewHeight: 158, modelWidth: 2.36, modelHeight: 1.58,
    joints: [],
  },
  {
    kind: 'stir-bar', labelKey: 'equipment.stirBar', viewWidth: 140, viewHeight: 50, modelWidth: 1.4, modelHeight: 0.5,
    joints: [],
  },
  {
    kind: 'water-bath', labelKey: 'equipment.waterBath', viewWidth: 260, viewHeight: 166, modelWidth: 2.6, modelHeight: 1.66,
    joints: [],
  },
  {
    kind: 'electronic-balance', labelKey: 'equipment.electronicBalance', viewWidth: 245, viewHeight: 140, modelWidth: 2.45, modelHeight: 1.4,
    joints: [],
  },
  {
    kind: 'syringe', labelKey: 'equipment.syringe', viewWidth: 345, viewHeight: 78, modelWidth: 3.45, modelHeight: 0.78,
    joints: [],
  },
  {
    kind: 'spatula', labelKey: 'equipment.spatula', viewWidth: 310, viewHeight: 60, modelWidth: 3.1, modelHeight: 0.6,
    joints: [],
  },
]

export const EQUIPMENT_CATALOG: EquipmentDefinition[] = definitions.map((item) => ({
  ...item,
  sourceMarkup: SOURCE_EQUIPMENT_MARKUP[item.kind],
}))

export const EQUIPMENT_BY_KIND = new Map(EQUIPMENT_CATALOG.map((item) => [item.kind, item]))
