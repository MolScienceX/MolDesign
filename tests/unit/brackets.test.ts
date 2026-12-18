import { describe, expect, it } from 'vitest'
import { bracketCenter, bracketTransform, normalizeAngle, pointerAngle, rotatedAabb, rotatedRectIntersectsPolygon, rotationAngle, toBracketLocal, type BracketObject } from '../../packages/core/src/services/document/graphics'
import { buildMoldContainer, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'

const base: BracketObject = { id: 'b1', kind: 'square', x1: 2, y1: 4, x2: 6, y2: 8 }

function applyTransform(transform: string, point: { x: number; y: number }) {
  // transform 形如 translate(tx ty) scale(sx sy) rotate(deg cx cy)
  const translate = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(transform)
  const scale = /scale\(([-\d.]+) ([-\d.]+)\)/.exec(transform)
  const rotate = /rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/.exec(transform)
  const tx = Number(translate?.[1] ?? 0)
  const ty = Number(translate?.[2] ?? 0)
  const sx = Number(scale?.[1] ?? 1)
  const sy = Number(scale?.[2] ?? 1)
  let x = point.x * sx
  let y = point.y * sy
  if (rotate) {
    const radians = Number(rotate[1]) * Math.PI / 180
    const cx = Number(rotate[2])
    const cy = Number(rotate[3])
    const dx = x - cx
    const dy = y - cy
    x = cx + dx * Math.cos(radians) - dy * Math.sin(radians)
    y = cy + dx * Math.sin(radians) + dy * Math.cos(radians)
  }
  return { x: x + tx, y: y + ty }
}

describe('括号旋转几何', () => {
  it('角度归一化到 [0,360)', () => {
    expect(normalizeAngle(-90)).toBe(270)
    expect(normalizeAngle(450)).toBe(90)
    expect(normalizeAngle(undefined)).toBe(0)
  })

  it('拖转角度由指针相对中心的屏幕角度差决定', () => {
    expect(pointerAngle({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(0)
    expect(pointerAngle({ x: 0, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(90)
    expect(pointerAngle({ x: 0, y: 0 }, { x: 0, y: -10 })).toBeCloseTo(-90)
    // 手柄在上方（-90°），拖到右上方（-45°）应顺时针转 45°。
    expect(rotationAngle(undefined, -90, -45)).toBeCloseTo(45)
    expect(rotationAngle(350, 0, 20)).toBeCloseTo(10)
    expect(rotationAngle(10, 20, 5)).toBeCloseTo(355)
  })

  it('未旋转时不输出 rotate，旋转后 pivot 是局部中心', () => {
    expect(bracketTransform(base, 1, 1, { x: 10, y: 20 })).toBe('translate(10 20) scale(1 1)')
    const rotated = bracketTransform({ ...base, angle: 90 }, 1, 1, { x: 10, y: 20 })
    expect(rotated).toBe('translate(10 20) scale(1 1) rotate(90 2 2)')
  })

  it('90° 旋转后中心不动、宽高互换', () => {
    const rotated: BracketObject = { ...base, angle: 90 }
    const width = base.x2 - base.x1
    const height = base.y2 - base.y1
    const transform = bracketTransform(rotated, 1, 1, { x: base.x1, y: base.y1 })
    // bracketPaths 的局部坐标从 (0,0) 开始，测试也必须用局部角点
    const corners = [
      { x: 0, y: 0 }, { x: width, y: 0 },
      { x: width, y: height }, { x: 0, y: height },
    ].map((corner) => applyTransform(transform, corner))
    const rotatedCenter = {
      x: (Math.min(...corners.map((point) => point.x)) + Math.max(...corners.map((point) => point.x))) / 2,
      y: (Math.min(...corners.map((point) => point.y)) + Math.max(...corners.map((point) => point.y))) / 2,
    }
    const center = bracketCenter(rotated)
    expect(rotatedCenter.x).toBeCloseTo(center.x)
    expect(rotatedCenter.y).toBeCloseTo(center.y)
    const aabb = rotatedAabb(rotated)
    expect(aabb.maxX - aabb.minX).toBeCloseTo(height)
    expect(aabb.maxY - aabb.minY).toBeCloseTo(width)
  })

  it('toBracketLocal 与正向旋转互为逆变换', () => {
    const bracket: BracketObject = { ...base, angle: 30 }
    const local = toBracketLocal({ x: 8, y: 9 }, bracket)
    const radians = 30 * Math.PI / 180
    const center = bracketCenter(bracket)
    const dx = local.x - center.x
    const dy = local.y - center.y
    const back = {
      x: center.x + dx * Math.cos(radians) - dy * Math.sin(radians),
      y: center.y + dx * Math.sin(radians) + dy * Math.cos(radians),
    }
    expect(back.x).toBeCloseTo(8, 5)
    expect(back.y).toBeCloseTo(9, 5)
  })

  it('SAT 能区分相交与不相交的旋转矩形', () => {
    const rotated: BracketObject = { ...base, angle: 45 }
    expect(rotatedRectIntersectsPolygon(rotated, [
      { x: 3, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 7 }, { x: 3, y: 7 },
    ])).toBe(true)
    expect(rotatedRectIntersectsPolygon(rotated, [
      { x: 20, y: 20 }, { x: 24, y: 20 }, { x: 24, y: 24 }, { x: 20, y: 24 },
    ])).toBe(false)
  })

  it('.mold 只写入非 0 角度，读取时归一化', () => {
    const meta = { documentId: '11111111-1111-4111-8111-111111111111', created: '2026-11-13T00:00:00.000Z', appVersion: '1.8.0', ketcherVersion: '3.18.0', omitted: [] }
    const withAngle = buildMoldContainer({
      ket: JSON.stringify({ root: { nodes: [] } }),
      svg: '<svg xmlns="http://www.w3.org/2000/svg" />',
      meta,
      brackets: [{ ...base, angle: 450 }],
    })
    const parsed = parseMoldContainer(withAngle)
    expect(parsed.brackets?.[0].angle).toBe(90)

    const withoutAngle = buildMoldContainer({
      ket: JSON.stringify({ root: { nodes: [] } }),
      svg: '<svg xmlns="http://www.w3.org/2000/svg" />',
      meta,
      brackets: [{ ...base, angle: 0 }],
    })
    const raw = parseMoldContainer(withoutAngle).brackets?.[0]
    expect(raw && 'angle' in raw).toBe(false)
    expect(raw?.angle).toBeUndefined()
  })
})
