import { type BracketObject, type PlateObject, type PlateSpot, clonePlate, ensurePlateLanes, normalizePlate, plateColumns, type EquipmentObject, normalizeEquipment } from './graphics'
import { cloneBrackets, clonePlates, documentStore, emit, markDirty, cloneEquipment } from './documentStore'

export function getBrackets(): BracketObject[] {
  return cloneBrackets()
}

export function addBracket(bracket: BracketObject): void {
  const before = cloneBrackets()
  documentStore.bracketObjects = [...documentStore.bracketObjects, { ...bracket }]
  if (!documentStore.performingHistory) {
    documentStore.history.record('brackets', '绘制括号', before, cloneBrackets())
  }
  markDirty(true)
  emit()
}

export function updateBracket(bracket: BracketObject, description = '移动括号'): void {
  if (!documentStore.bracketObjects.some((item) => item.id === bracket.id)) return
  const before = cloneBrackets()
  documentStore.bracketObjects = documentStore.bracketObjects.map((item) => item.id === bracket.id ? { ...bracket } : item)
  if (!documentStore.performingHistory) {
    documentStore.history.record('brackets', description, before, cloneBrackets())
  }
  markDirty(true)
  emit()
}

export function deleteBracket(id: string): void {
  if (!documentStore.bracketObjects.some((item) => item.id === id)) return
  const before = cloneBrackets()
  documentStore.bracketObjects = documentStore.bracketObjects.filter((item) => item.id !== id)
  if (!documentStore.performingHistory) {
    documentStore.history.record('brackets', '删除括号', before, cloneBrackets())
  }
  markDirty(true)
  emit()
}

export function getPlates(): PlateObject[] {
  return clonePlates()
}

export function addPlate(plate: PlateObject): void {
  const normalized = normalizePlate(plate)
  const before = clonePlates()
  documentStore.plateObjects = [...documentStore.plateObjects, clonePlate(normalized)]
  if (!documentStore.performingHistory) {
    documentStore.history.record('plates', '放置薄层色谱板', before, clonePlates())
  }
  markDirty(true)
  emit()
}

export function updatePlate(plate: PlateObject, description = '移动薄层色谱板'): void {
  if (!documentStore.plateObjects.some((item) => item.id === plate.id)) return
  const normalized = normalizePlate(plate)
  const before = clonePlates()
  documentStore.plateObjects = documentStore.plateObjects.map((item) => item.id === plate.id ? clonePlate(normalized) : clonePlate(item))
  if (!documentStore.performingHistory) {
    documentStore.history.record('plates', description, before, clonePlates())
  }
  markDirty(true)
  emit()
}

export function addPlateSpot(plateId: string, laneIndex: number, rf: number): PlateSpot | null {
  const plate = documentStore.plateObjects.find((item) => item.id === plateId)
  if (!plate || !Number.isFinite(rf)) return null
  const normalized = normalizePlate(plate)
  const lanes = ensurePlateLanes(normalized)
  const target = Math.max(0, Math.min(plateColumns(normalized) - 1, Math.round(laneIndex)))
  const spot = { id: crypto.randomUUID(), rf: Math.max(0, Math.min(1, rf)) }
  lanes[target] = { ...lanes[target], spots: [...lanes[target].spots, spot] }
  updatePlate({ ...normalized, lanes }, '添加斑点')
  return spot
}

export function movePlateSpot(plateId: string, laneId: string, spotId: string, rf: number): void {
  if (!Number.isFinite(rf)) return
  const plate = documentStore.plateObjects.find((item) => item.id === plateId)
  if (!plate) return
  const normalized = normalizePlate(plate)
  const lanes = ensurePlateLanes(normalized).map((lane) => lane.id === laneId
    ? { ...lane, spots: lane.spots.map((spot) => spot.id === spotId ? { ...spot, rf: Math.max(0, Math.min(1, rf)) } : spot) }
    : lane)
  updatePlate({ ...normalized, lanes }, '移动斑点')
}

export function deletePlateSpot(plateId: string, laneId: string, spotId: string): void {
  const plate = documentStore.plateObjects.find((item) => item.id === plateId)
  if (!plate) return
  const normalized = normalizePlate(plate)
  const lanes = ensurePlateLanes(normalized).map((lane) => lane.id === laneId
    ? { ...lane, spots: lane.spots.filter((spot) => spot.id !== spotId) }
    : lane)
  updatePlate({ ...normalized, lanes }, '删除斑点')
}

export function deletePlate(id: string | ReadonlySet<string>, equipmentIds?: ReadonlySet<string>): void {
  const ids = typeof id === 'string' ? new Set([id]) : id
  if (!documentStore.plateObjects.some((plate) => ids.has(plate.id))) return
  const before = clonePlates()
  const mixed = equipmentIds?.size ? { plates: before, equipment: cloneEquipment(), brackets: cloneBrackets() } : null
  documentStore.plateObjects = documentStore.plateObjects.filter((plate) => !ids.has(plate.id))
  if (mixed && equipmentIds) {
    documentStore.equipmentObjects = documentStore.equipmentObjects.filter((item) => !equipmentIds.has(item.id))
  }
  if (!documentStore.performingHistory) {
    if (mixed) {
      documentStore.history.record('composite', '删除色谱板与器材', mixed,
        { plates: clonePlates(), equipment: cloneEquipment(), brackets: cloneBrackets() })
    } else {
      documentStore.history.record('plates', '删除薄层色谱板', before, clonePlates())
    }
  }
  markDirty(true)
  emit()
}

export function getEquipment(): EquipmentObject[] {
  return cloneEquipment()
}

export function addEquipment(equipment: EquipmentObject): void {
  const normalized = normalizeEquipment(equipment)
  const before = cloneEquipment()
  documentStore.equipmentObjects = [...documentStore.equipmentObjects, { ...normalized }]
  if (!documentStore.performingHistory) {
    documentStore.history.record('equipment', '放置化学器材', before, cloneEquipment())
  }
  markDirty(true)
  emit()
}

export function updateEquipment(equipment: EquipmentObject, description = '变换化学器材'): void {
  if (!documentStore.equipmentObjects.some((item) => item.id === equipment.id)) return
  const normalized = normalizeEquipment(equipment)
  const before = cloneEquipment()
  documentStore.equipmentObjects = documentStore.equipmentObjects.map((item) => item.id === equipment.id ? { ...normalized } : item)
  if (!documentStore.performingHistory) {
    documentStore.history.record('equipment', description, before, cloneEquipment())
  }
  markDirty(true)
  emit()
}

export function deleteEquipment(id: string | ReadonlySet<string>): void {
  const ids = typeof id === 'string' ? new Set([id]) : id
  if (!documentStore.equipmentObjects.some((item) => ids.has(item.id))) return
  const before = cloneEquipment()
  documentStore.equipmentObjects = documentStore.equipmentObjects.filter((item) => !ids.has(item.id))
  if (!documentStore.performingHistory) {
    documentStore.history.record('equipment', '删除化学器材', before, cloneEquipment())
  }
  markDirty(true)
  emit()
}
