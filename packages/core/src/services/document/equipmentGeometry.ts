import type { EquipmentDefinition, EquipmentJointDefinition } from './equipmentCatalog'
import type { EquipmentKind, EquipmentObject } from './graphics'

export interface EquipmentJointWorld {
  equipmentId: string
  jointId: string
  type: string
  gender: 'male' | 'female'
  x: number
  y: number
  dx: number
  dy: number
  radius: number
}

export interface EquipmentSnapResult {
  movingId: string
  targetId: string
  sourceJointId: string
  targetJointId: string
  angle: number
  dx: number
  dy: number
  distance: number
  angleDeg: number
  targetX: number
  targetY: number
}

type DefinitionLookup = (kind: EquipmentKind) => EquipmentDefinition | undefined

function rotateVector(x: number, y: number, angleDeg: number): { x: number; y: number } {
  const radians = angleDeg * Math.PI / 180
  return {
    x: x * Math.cos(radians) - y * Math.sin(radians),
    y: x * Math.sin(radians) + y * Math.cos(radians),
  }
}

function normalize(x: number, y: number): { x: number; y: number } {
  const length = Math.hypot(x, y)
  return length > 1e-9 ? { x: x / length, y: y / length } : { x: 0, y: 0 }
}

/**
 * Convert a catalog joint from the asset viewBox to Ketcher model coordinates.
 * `x/y` is the unrotated viewBox origin; scale/angle act around the viewBox centre.
 * 100 local SVG units equal 1 Ketcher model unit.
 */
export function equipmentJointWorld(
  equipment: EquipmentObject,
  definition: EquipmentDefinition,
  joint: EquipmentJointDefinition,
): EquipmentJointWorld {
  const localScale = definition.modelWidth / definition.viewWidth
  const centerLocalX = definition.viewWidth / 2
  const centerLocalY = definition.viewHeight / 2
  // The object x/y is the viewBox top-left model position; the renderer scales the
  // local box around its centre, so the centre's offset also scales with the object.
  const centerModelX = equipment.x + centerLocalX * localScale * equipment.scale
  const centerModelY = equipment.y + centerLocalY * localScale * equipment.scale
  const relative = rotateVector(
    (joint.x - centerLocalX) * localScale * equipment.scale,
    (joint.y - centerLocalY) * localScale * equipment.scale,
    equipment.angle ?? 0,
  )
  const rotatedDirection = rotateVector(joint.dx, joint.dy, equipment.angle ?? 0)
  const direction = normalize(rotatedDirection.x, rotatedDirection.y)
  return {
    equipmentId: equipment.id,
    jointId: joint.id,
    type: joint.type,
    gender: joint.gender,
    x: centerModelX + relative.x,
    y: centerModelY + relative.y,
    dx: direction.x,
    dy: direction.y,
    radius: joint.acceptRadius * localScale * equipment.scale,
  }
}

export function angleBetweenJoints(a: { dx: number; dy: number }, b: { dx: number; dy: number }): number {
  return Math.acos(Math.max(-1, Math.min(1, a.dx * b.dx + a.dy * b.dy))) * 180 / Math.PI
}

export function findEquipmentSnap(
  moving: EquipmentObject,
  all: EquipmentObject[],
  definitionFor: DefinitionLookup,
): EquipmentSnapResult | null {
  const movingDefinition = definitionFor(moving.kind)
  if (!movingDefinition || movingDefinition.joints.length === 0) return null
  let best: EquipmentSnapResult | null = null
  for (const target of all) {
    if (target.id === moving.id) continue
    const targetDefinition = definitionFor(target.kind)
    if (!targetDefinition || targetDefinition.joints.length === 0) continue
    for (const sourceJoint of movingDefinition.joints) {
      const sourceWorld = equipmentJointWorld(moving, movingDefinition, sourceJoint)
      for (const targetJoint of targetDefinition.joints) {
        if (sourceJoint.type !== targetJoint.type) continue
        if (sourceJoint.gender === targetJoint.gender) continue
        const sourceKey = `${moving.kind}:${sourceJoint.id}`
        const targetKey = `${target.kind}:${targetJoint.id}`
        if (!sourceJoint.mates?.includes(targetKey) && !targetJoint.mates?.includes(sourceKey)) continue
        const targetWorld = equipmentJointWorld(target, targetDefinition, targetJoint)
        const angleDeg = angleBetweenJoints(sourceWorld, targetWorld)
        // At the exact cutoff, rotating both normals can introduce a rounding error.
        const tolerance = Math.min(sourceJoint.acceptAngleDeg, targetJoint.acceptAngleDeg)
        if (180 - angleDeg > tolerance + 1e-9) continue
        const distance = Math.hypot(targetWorld.x - sourceWorld.x, targetWorld.y - sourceWorld.y)
        if (distance > Math.max(sourceWorld.radius, targetWorld.radius) + 1e-9) continue
        if (best === null || distance < best.distance - 1e-9) {
          // Align the moving normal exactly opposite the target normal before translating.
          // Signed angle in the y-down canvas: positive rotates clockwise.
          const desiredX = -targetWorld.dx
          const desiredY = -targetWorld.dy
          const cross = sourceWorld.dx * desiredY - sourceWorld.dy * desiredX
          const dot = sourceWorld.dx * desiredX + sourceWorld.dy * desiredY
          const delta = Math.atan2(cross, dot) * 180 / Math.PI
          const angle = (((moving.angle ?? 0) + delta) % 360 + 360) % 360
          const rotatedMoving = { ...moving, angle }
          const rotatedSource = equipmentJointWorld(rotatedMoving, movingDefinition, sourceJoint)
          best = {
            movingId: moving.id,
            targetId: target.id,
            sourceJointId: sourceJoint.id,
            targetJointId: targetJoint.id,
            angle,
            dx: targetWorld.x - rotatedSource.x,
            dy: targetWorld.y - rotatedSource.y,
            distance,
            angleDeg,
            targetX: targetWorld.x,
            targetY: targetWorld.y,
          }
        }
      }
    }
  }
  return best
}
