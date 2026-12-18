import { describe, expect, it } from 'vitest'
import { EQUIPMENT_BY_KIND } from '../../packages/core/src/services/document/equipmentCatalog'
import { equipmentJointWorld, findEquipmentSnap } from '../../packages/core/src/services/document/equipmentGeometry'
import type { EquipmentObject } from '../../packages/core/src/services/document/graphics'

const define = (kind: string) => EQUIPMENT_BY_KIND.get(kind as never)
const flask = (x = 10, y = 10): EquipmentObject => ({ id: 'flask', kind: 'round-bottom-flask', x, y, scale: 1, angle: 0 })
const head = (x = 0, y = 0): EquipmentObject => ({ id: 'head', kind: 'distillation-head', x, y, scale: 1, angle: 0 })

function alignHeadToFlask(target: EquipmentObject, source: EquipmentObject, offsetX = 0, offsetY = 0): EquipmentObject {
  const fd = define('round-bottom-flask')!
  const hd = define('distillation-head')!
  const fj = fd.joints[0]
  const hj = hd.joints[0]
  const f = equipmentJointWorld(target, fd, fj)
  const h = equipmentJointWorld(source, hd, hj)
  const moved = { ...source, x: source.x + f.x - h.x + offsetX, y: source.y + f.y - h.y + offsetY }
  return moved
}

describe('T08.2 equipment joint snapping', () => {
  it('snaps opposite compatible joints and returns the translation', () => {
    const target = flask(10, 10)
    const source = alignHeadToFlask(target, head(2, 3), 0.12, -0.05)
    const snap = findEquipmentSnap(source, [target, source], define)
    expect(snap).toMatchObject({ targetId: 'flask', sourceJointId: 'joint-24-40-bottom', targetJointId: 'joint-24-40-neck' })
    expect(snap?.angleDeg).toBeCloseTo(180, 6)
    expect(snap?.distance).toBeLessThan(0.18)
    expect(snap?.dx).toBeCloseTo(-0.12, 6)
    expect(snap?.dy).toBeCloseTo(0.05, 6)
  })

  it('accepts 165 degrees and rejects 160 and 0 degrees', () => {
    const target = flask(10, 10)
    const at15 = alignHeadToFlask(target, { ...head(2, 3), angle: 15 })
    expect(findEquipmentSnap(at15, [target], define)?.angleDeg).toBeCloseTo(165, 6)
    const at20 = alignHeadToFlask(target, { ...head(2, 3), angle: 20 })
    expect(findEquipmentSnap(at20, [target], define)).toBeNull()
    const at180 = alignHeadToFlask(target, { ...head(2, 3), angle: 180 })
    expect(findEquipmentSnap(at180, [target], define)).toBeNull()
  })

  it('uses the largest visible joint radius for the distance threshold', () => {
    const target = flask(10, 10)
    const inside = alignHeadToFlask(target, head(2, 3), 0.17, 0)
    const outside = alignHeadToFlask(target, head(2, 3), 0.19, 0)
    expect(findEquipmentSnap(inside, [target], define)).not.toBeNull()
    expect(findEquipmentSnap(outside, [target], define)).toBeNull()
  })

  it('handles rotation and scale on both participating objects', () => {
    const target = { ...flask(10, 10), angle: 15, scale: 2 }
    const source = alignHeadToFlask(target, { ...head(2, 3), angle: 15, scale: 2 })
    const snap = findEquipmentSnap(source, [target], define)
    expect(snap).not.toBeNull()
    expect(snap?.angleDeg).toBeCloseTo(180, 6)
  })

  it('chooses the nearest compatible joint and keeps a stable order on ties', () => {
    const targetA = { ...flask(10, 10), id: 'flask-a' }
    const targetB = { ...flask(12, 10), id: 'flask-b' }
    const nearB = alignHeadToFlask(targetB, head(2, 3), 0.05, 0)
    expect(findEquipmentSnap(nearB, [targetA, targetB], define)?.targetId).toBe('flask-b')
    const tie = alignHeadToFlask(targetA, head(2, 3), 0.1, 0)
    expect(findEquipmentSnap(tie, [targetA, { ...targetA, id: 'flask-c' }], define)?.targetId).toBe('flask-a')
  })

  it('ignores same equipment, unmatched type/gender, and materials without joints', () => {
    const target = flask(10, 10)
    const source = alignHeadToFlask(target, head(2, 3))
    expect(findEquipmentSnap(target, [target], define)).toBeNull()
    const hotplate: EquipmentObject = { id: 'h', kind: 'hotplate', x: source.x, y: source.y, scale: 1, angle: 0 }
    expect(findEquipmentSnap(source, [hotplate], define)).toBeNull()
    const beaker: EquipmentObject = { id: 'b', kind: 'beaker', x: source.x, y: source.y, scale: 1, angle: 0 }
    expect(findEquipmentSnap(source, [target, beaker], define)).not.toBeNull()
  })

  it('keeps the angular boundary inclusive at every orientation', () => {
    for (let angle = 0; angle < 360; angle += 15) {
      const target = { ...flask(), angle }
      for (const delta of [-15.01, -15, 0, 15, 15.01]) {
        const moving = alignHeadToFlask(target, { ...head(), angle: (angle + delta + 360) % 360 }, 0.03)
        const snap = findEquipmentSnap(moving, [target], define)
        expect(Boolean(snap), `target ${angle}, delta ${delta}`).toBe(Math.abs(delta) <= 15)
        if (snap) expect(snap.angle).toBeCloseTo(angle, 6)
      }
    }
  })
})
