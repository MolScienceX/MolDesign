export interface GeometryPoint {
  x: number
  y: number
}

function cross(a: GeometryPoint, b: GeometryPoint, c: GeometryPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function near(a: GeometryPoint, b: GeometryPoint, epsilon: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= epsilon
}

function onSegment(a: GeometryPoint, b: GeometryPoint, point: GeometryPoint, epsilon: number): boolean {
  return point.x >= Math.min(a.x, b.x) - epsilon && point.x <= Math.max(a.x, b.x) + epsilon && point.y >= Math.min(a.y, b.y) - epsilon && point.y <= Math.max(a.y, b.y) + epsilon
}

export function segmentsOverlap(a: GeometryPoint, b: GeometryPoint, c: GeometryPoint, d: GeometryPoint, epsilon = 0.05): boolean {
  if (near(a, c, epsilon) || near(a, d, epsilon) || near(b, c, epsilon) || near(b, d, epsilon)) return true
  if (Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) > Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + epsilon) return false
  if (Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) > Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + epsilon) return false
  const abC = cross(a, b, c)
  const abD = cross(a, b, d)
  const cdA = cross(c, d, a)
  const cdB = cross(c, d, b)
  if (abC * abD < 0 && cdA * cdB < 0) return true
  if (Math.abs(abC) <= epsilon && onSegment(a, b, c, epsilon)) return true
  if (Math.abs(abD) <= epsilon && onSegment(a, b, d, epsilon)) return true
  if (Math.abs(cdA) <= epsilon && onSegment(c, d, a, epsilon)) return true
  return Math.abs(cdB) <= epsilon && onSegment(c, d, b, epsilon)
}
