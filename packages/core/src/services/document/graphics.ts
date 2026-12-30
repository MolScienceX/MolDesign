export type BracketKind = 'square' | 'round' | 'curly'

export interface PlateSpot {
  id: string
  /** 相对板基线的 Rf，0 为基线，1 为前沿。 */
  rf: number
}

export interface PlateLane {
  id: string
  name?: string
  spots: PlateSpot[]
}

/** 最小薄层色谱板：模型坐标中的轴对齐矩形，x/y 为左上角，y 轴向下。 */
export interface PlateObject {
  id: string
  kind: 'tlc'
  x: number
  y: number
  width: number
  height: number
  /** 落板时确认的列数；旧文件缺省为 1。 */
  columns?: number
  /** 每列的斑点；旧文件缺省为空，首次加点时创建。 */
  lanes?: PlateLane[]
}

/** 板内基线/前沿的模型高度比例；展开方向由下向上。 */
export const PLATE_BASELINE_RATIO = 0.78
export const PLATE_FRONT_RATIO = 0.08

export interface PlateAspectPreset {
  id: string
  label: string
  width: number
  height: number
  columns: number
}

export const PLATE_ASPECT_PRESETS: PlateAspectPreset[] = [
  { id: '1.3x3.4', label: '1.3:3.4', width: 1.3, height: 3.4, columns: 1 },
  { id: '1x2', label: '1:2', width: 1.6, height: 3.2, columns: 2 },
  { id: '2.2x2.6', label: '2.2:2.6', width: 2.2, height: 2.6, columns: 3 },
  { id: '1x1', label: '1:1', width: 3.2, height: 3.2, columns: 4 },
  { id: '2x1', label: '2:1', width: 4.4, height: 2.2, columns: 6 },
  { id: '3x1', label: '3:1', width: 5.4, height: 1.8, columns: 8 },
]

export const PLATE_MIN_DIMENSION = 0.8

/** 同宽高比下约为原来两倍。保留窄板单列和中间列数，避免小板挤成一团。 */
export function plateColumnsForAspect(width: number, height: number): number {
  const ratio = width / Math.max(height, 1e-6)
  if (!Number.isFinite(ratio) || ratio < 0.45) return 1
  const count = ratio < 0.8 ? 2 : ratio < 0.95 ? 3 : Math.round(ratio * 2) + 2
  return Math.max(1, Math.min(8, count, Math.floor(width / 0.66)))
}

/** Only a new plate gets starting spots. Opening an old plate or deleting the last spot must leave it empty. */
export function newPlateLanes(plate: PlateObject): PlateLane[] {
  return Array.from({ length: plateColumns(plate) }, () => ({
    id: crypto.randomUUID(),
    spots: [{ id: crypto.randomUUID(), rf: 0 }],
  }))
}

/** Canvas and exported SVG share text wrapping, in their respective projected units. */
export function plateNameLines(name: string, laneWidth: number, fontSize: number): string[] {
  const lines: string[] = []
  let line = ''
  let width = 0
  for (const char of name) {
    const advance = fontSize * (/[a-z0-9 .,()-]/.test(char) ? 0.6 : 1)
    if (line && width + advance > laneWidth - 2) {
      lines.push(line)
      line = ''
      width = 0
    }
    line += char
    width += advance
  }
  if (line) lines.push(line)
  return lines
}

export function plateTextLayout(lanes: PlateLane[], laneWidth: number, height: number) {
  const rfSize = Math.max(8, Math.min(10, laneWidth / 2.65))
  const rfWidth = laneWidth < rfSize * 2.5 ? Math.max(1, laneWidth - 3) : undefined
  const nameSize = Math.max(7, Math.min(11, laneWidth / 2.2))
  const offsets = new Map<string, number>()
  let nameOffset = 4
  for (const lane of lanes) {
    // Flow readings downwards only when they would hit another spot, label or the bottom rule.
    const dots = lane.spots.map(spot => ({
      id: spot.id, y: (PLATE_BASELINE_RATIO - spot.rf * (PLATE_BASELINE_RATIO - PLATE_FRONT_RATIO)) * height,
    })).sort((a, b) => a.y - b.y)
    const inkHeight = rfSize <= 8 ? 6.5 : rfSize + 1
    const obstacles = [
      ...dots.map(dot => ({ top: dot.y - 4.5, end: dot.y + (rfSize <= 8 ? 5 : 6) })),
      ...[height * PLATE_BASELINE_RATIO, height].map(y => ({ top: y - 2, end: y + 2.5 })),
    ].sort((a, b) => a.top - b.top)
    let next = 0
    let obstacle = 0
    for (const dot of dots) {
      let top = Math.max(dot.y + 5, next)
      while (obstacle < obstacles.length && obstacles[obstacle].top < top + inkHeight) {
        top = Math.max(top, obstacles[obstacle++].end)
      }
      offsets.set(dot.id, top + inkHeight - dot.y)
      next = top + inkHeight + 3
      nameOffset = Math.max(nameOffset, next - height + 3)
    }
  }
  return { rfSize, rfWidth, nameSize, offsets, nameOffset }
}

export interface PlateDragGeometry {
  x: number
  y: number
  width: number
  height: number
  columns: number
  /** 屏幕坐标的预览外框（CSS px）。 */
  screenLeft: number
  screenTop: number
  screenWidth: number
  screenHeight: number
  sized: boolean
}

export function plateColumns(plate: Pick<PlateObject, 'columns' | 'lanes'>): number {
  const raw = plate.columns ?? plate.lanes?.length ?? 1
  return Number.isFinite(raw) ? Math.max(1, Math.min(12, Math.round(raw))) : 1
}

export function clonePlate(plate: PlateObject): PlateObject {
  return {
    ...plate,
    ...(plate.lanes ? { lanes: plate.lanes.map((lane) => ({ ...lane, spots: lane.spots.map((spot) => ({ ...spot })) })) } : {}),
  }
}

/** 旧板没有 lanes 时按列补空列；返回新数组，不改动输入。 */
export function ensurePlateLanes(plate: PlateObject): PlateLane[] {
  const columns = plateColumns(plate)
  const lanes = (plate.lanes ?? []).map((lane) => ({ ...lane, spots: lane.spots.map((spot) => ({ ...spot })) }))
  while (lanes.length < columns) lanes.push({ id: crypto.randomUUID(), spots: [] })
  return lanes.slice(0, columns)
}

export function plateLaneCenter(plate: PlateObject, index: number): number {
  const columns = plateColumns(plate)
  return plate.x + plate.width * ((Math.min(columns - 1, Math.max(0, index)) + 0.5) / columns)
}

export function plateBaselineY(plate: PlateObject): number {
  return plate.y + plate.height * PLATE_BASELINE_RATIO
}

export function plateFrontY(plate: PlateObject): number {
  return plate.y + plate.height * PLATE_FRONT_RATIO
}

export function plateSpotY(plate: PlateObject, rf: number): number {
  const baseline = plateBaselineY(plate)
  const front = plateFrontY(plate)
  return baseline - (baseline - front) * Math.max(0, Math.min(1, rf))
}

/** 基线到前沿的模型距离；退化时返回 0，调用方必须按无效预览处理。 */
export function plateRfSpan(plate: PlateObject): number {
  const span = plateBaselineY(plate) - plateFrontY(plate)
  return Number.isFinite(span) && span > 1e-6 ? span : 0
}

export function plateRfFromY(plate: PlateObject, y: number): number | null {
  const span = plateRfSpan(plate)
  if (span <= 0 || !Number.isFinite(y)) return null
  const rf = (plateBaselineY(plate) - y) / span
  return Number.isFinite(rf) ? Math.max(0, Math.min(1, rf)) : null
}

export function normalizePlate(plate: PlateObject): PlateObject {
  return {
    ...clonePlate(plate),
    x: Math.min(plate.x, plate.x + plate.width),
    y: Math.min(plate.y, plate.y + plate.height),
    width: Math.abs(plate.width),
    height: Math.abs(plate.height),
    columns: plateColumns(plate),
    lanes: ensurePlateLanes(plate),
  }
}

export interface BracketObject {
  id: string
  kind: BracketKind
  x1: number
  y1: number
  x2: number
  y2: number
  /** 绕自身中心的旋转角（度，[0,360)）。缺省视为 0；0 不写入 graphics.json。 */
  angle?: number
}

export function normalizeAngle(angle: number | undefined): number {
  if (angle === undefined || !Number.isFinite(angle)) return 0
  const normalized = ((angle % 360) + 360) % 360
  return normalized === 360 ? 0 : normalized
}

/** 指针相对中心的角度（度，client/屏幕坐标，y 向下，顺时针为正）。 */
export function pointerAngle(center: { x: number; y: number }, point: { x: number; y: number }): number {
  return Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI
}

/** 由按下时的指针角度和当前指针角度求括号新角度，正方向与 bracketTransform 的 rotate 一致。 */
export function rotationAngle(originalAngle: number | undefined, startPointerAngle: number, currentPointerAngle: number): number {
  return normalizeAngle(normalizeAngle(originalAngle) + currentPointerAngle - startPointerAngle)
}

export function normalizeBracket(bracket: BracketObject): BracketObject {
  return {
    ...bracket,
    x1: Math.min(bracket.x1, bracket.x2),
    y1: Math.min(bracket.y1, bracket.y2),
    x2: Math.max(bracket.x1, bracket.x2),
    y2: Math.max(bracket.y1, bracket.y2),
    angle: bracket.angle === undefined ? undefined : normalizeAngle(bracket.angle),
  }
}

export function bracketCenter(bracket: BracketObject): { x: number; y: number } {
  const normalized = normalizeBracket(bracket)
  return { x: (normalized.x1 + normalized.x2) / 2, y: (normalized.y1 + normalized.y2) / 2 }
}

export function bracketTransform(
  bracket: BracketObject,
  scaleX: number,
  scaleY: number,
  topLeft: { x: number; y: number },
): string {
  const normalized = normalizeBracket(bracket)
  const base = `translate(${topLeft.x} ${topLeft.y}) scale(${scaleX} ${scaleY})`
  if (!normalized.angle) return base
  // bracketPaths 的局部坐标从 (0,0) 开始，rotate 位于 scale 右侧，
  // 所以 pivot 必须是未缩放的局部中心，不能再加 topLeft 或乘 scale。
  return `${base} rotate(${normalized.angle} ${(normalized.x2 - normalized.x1) / 2} ${(normalized.y2 - normalized.y1) / 2})`
}

/** 把模型坐标点逆旋转到括号局部坐标系（输入必须是 pageToModel 后的点）。 */
export function toBracketLocal(point: { x: number; y: number }, bracket: BracketObject): { x: number; y: number } {
  const center = bracketCenter(bracket)
  const angle = -normalizeAngle(bracket.angle) * Math.PI / 180
  const x = point.x - center.x
  const y = point.y - center.y
  return {
    x: center.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: center.y + x * Math.sin(angle) + y * Math.cos(angle),
  }
}

/** 旋转后的轴对齐包围盒（四角绕中心旋转后取 min/max）。 */
export function rotatedAabb(bracket: BracketObject): { minX: number; minY: number; maxX: number; maxY: number } {
  const normalized = normalizeBracket(bracket)
  if (!normalized.angle) return { minX: normalized.x1, minY: normalized.y1, maxX: normalized.x2, maxY: normalized.y2 }
  const center = bracketCenter(normalized)
  const radians = normalized.angle * Math.PI / 180
  const corners = [
    { x: normalized.x1, y: normalized.y1 },
    { x: normalized.x2, y: normalized.y1 },
    { x: normalized.x2, y: normalized.y2 },
    { x: normalized.x1, y: normalized.y2 },
  ].map((corner) => {
    const x = corner.x - center.x
    const y = corner.y - center.y
    return {
      x: center.x + x * Math.cos(radians) - y * Math.sin(radians),
      y: center.y + x * Math.sin(radians) + y * Math.cos(radians),
    }
  })
  return {
    minX: Math.min(...corners.map((corner) => corner.x)),
    minY: Math.min(...corners.map((corner) => corner.y)),
    maxX: Math.max(...corners.map((corner) => corner.x)),
    maxY: Math.max(...corners.map((corner) => corner.y)),
  }
}

/** 旋转矩形与任意凸多边形（选择框）的 SAT 相交检测，全部使用模型坐标。 */
export function rotatedRectIntersectsPolygon(normalized: Omit<BracketObject, 'kind' | 'id'>, polygon: Array<{ x: number; y: number }>): boolean {
  if (polygon.length < 3) return false
  const center = { x: (normalized.x1 + normalized.x2) / 2, y: (normalized.y1 + normalized.y2) / 2 }
  const radians = normalizeAngle(normalized.angle) * Math.PI / 180
  const axes = [
    { x: Math.cos(radians), y: Math.sin(radians) },
    { x: -Math.sin(radians), y: Math.cos(radians) },
  ]
  for (let index = 0; index < polygon.length; index += 1) {
    const next = polygon[(index + 1) % polygon.length]
    const edge = { x: next.x - polygon[index].x, y: next.y - polygon[index].y }
    const length = Math.hypot(edge.x, edge.y)
    if (length < 1e-9) continue
    axes.push({ x: -edge.y / length, y: edge.x / length })
  }
  const corners = [
    { x: normalized.x1, y: normalized.y1 },
    { x: normalized.x2, y: normalized.y1 },
    { x: normalized.x2, y: normalized.y2 },
    { x: normalized.x1, y: normalized.y2 },
  ].map((corner) => {
    const x = corner.x - center.x
    const y = corner.y - center.y
    return {
      x: center.x + x * Math.cos(radians) - y * Math.sin(radians),
      y: center.y + x * Math.sin(radians) + y * Math.cos(radians),
    }
  })
  for (const axis of axes) {
    const project = (points: Array<{ x: number; y: number }>) => {
      const values = points.map((point) => point.x * axis.x + point.y * axis.y)
      return { min: Math.min(...values), max: Math.max(...values) }
    }
    const a = project(corners)
    const b = project(polygon)
    if (a.max < b.min || b.max < a.min) return false
  }
  return true
}

export function bracketPaths(bracket: BracketObject): string[] {
  const { x1, y1, x2, y2, kind } = normalizeBracket(bracket)
  const width = x2 - x1
  const height = y2 - y1
  const arm = Math.min(0.3, Math.max(0.12, width / 4))
  const middle = height / 2
  if (kind === 'square') {
    return [
      `M${arm},0H0V${height}H${arm}`,
      `M${width - arm},0H${width}V${height}H${width - arm}`,
    ]
  }
  if (kind === 'round') {
    return [
      `M${arm},0Q${-arm},${middle} ${arm},${height}`,
      `M${width - arm},0Q${width + arm},${middle} ${width - arm},${height}`,
    ]
  }
  return [
    `M${arm},0Q0,0 0,${middle - 0.12}Q${-arm},${middle} 0,${middle + 0.12}Q0,${height} ${arm},${height}`,
    `M${width - arm},0Q${width},0 ${width},${middle - 0.12}Q${width + arm},${middle} ${width},${middle + 0.12}Q${width},${height} ${width - arm},${height}`,
  ]
}

export function segmentHitsRect(
  start: { x: number; y: number },
  end: { x: number; y: number },
  rect: { minX: number; minY: number; maxX: number; maxY: number },
): boolean {
  const inside = (point: { x: number; y: number }) => point.x >= rect.minX && point.x <= rect.maxX && point.y >= rect.minY && point.y <= rect.maxY
  if (inside(start) || inside(end)) return true
  const edges = [
    [{ x: rect.minX, y: rect.minY }, { x: rect.maxX, y: rect.minY }],
    [{ x: rect.maxX, y: rect.minY }, { x: rect.maxX, y: rect.maxY }],
    [{ x: rect.maxX, y: rect.maxY }, { x: rect.minX, y: rect.maxY }],
    [{ x: rect.minX, y: rect.maxY }, { x: rect.minX, y: rect.minY }],
  ]
  const cross = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x * b.y - a.y * b.x
  const subtract = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: a.x - b.x, y: a.y - b.y })
  return edges.some(([a, b]) => {
    const r = subtract(end, start)
    const s = subtract(b, a)
    const denominator = cross(r, s)
    if (Math.abs(denominator) < 1e-9) return false
    const delta = subtract(a, start)
    const t = cross(delta, s) / denominator
    const u = cross(delta, r) / denominator
    return t >= 0 && t <= 1 && u >= 0 && u <= 1
  })
}

export const EQUIPMENT_KINDS = [
  'beaker',
  'erlenmeyer-flask',
  'round-bottom-flask',
  'test-tube',
  'graduated-cylinder',
  'funnel',
  'condenser',
  'hotplate',
  'separatory-funnel',
  'dropping-funnel',
  'three-neck-flask',
  'distillation-head',
  'volumetric-flask',
  'flat-bottom-flask',
  'two-neck-flask',
  'dropper',
  'watch-glass',
  'evaporating-dish',
  'retort-stand',
  'utility-clamp',
  'ring-clamp',
  'bosshead',
  'test-tube-rack',
  'tripod',
  'spirit-lamp',
  'wire-gauze',
  'thermometer',
  'glass-rod',
  'burette',
  'burette-clamp',
  'buchner-funnel',
  'filter-flask',
  'chromatography-column',
  'wash-bottle',
  'volumetric-pipette',
  'graduated-pipette',
  'micropipette',
  'nmr-tube',
  'cuvette',
  'petri-dish',
  'sample-vial',
  'centrifuge-tube',
  'drying-tube',
  'gas-jar',
  'gas-wash-bottle',
  'desiccator',
  'crucible',
  'mortar-pestle',
  'heating-mantle',
  'stir-bar',
  'water-bath',
  'electronic-balance',
  'syringe',
  'spatula',
] as const

export type EquipmentKind = typeof EQUIPMENT_KINDS[number]
export const NEW_EQUIPMENT_SCALE = 1.25

/** 实验器材：x/y 为模型坐标中的局部原点（素材 viewBox 左上角），scale/angle 为对象自身变换。 */
export interface EquipmentObject {
  id: string
  kind: EquipmentKind
  x: number
  y: number
  scale: number
  angle?: number
}

export function normalizeEquipment(equipment: EquipmentObject): EquipmentObject {
  const scale = Number.isFinite(equipment.scale) ? Math.min(8, Math.max(0.1, equipment.scale)) : 1
  return {
    ...equipment,
    x: Number.isFinite(equipment.x) ? equipment.x : 0,
    y: Number.isFinite(equipment.y) ? equipment.y : 0,
    scale,
    angle: normalizeAngle(equipment.angle),
  }
}
