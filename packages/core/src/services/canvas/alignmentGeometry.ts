export interface ObjectBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

export function alignmentOffsets(bounds: ObjectBounds[], mode: AlignMode): Array<{ dx: number; dy: number }> {
  if (bounds.length < 2) throw new Error('对齐需要至少两个独立对象：当前选区内只有 1 个连通结构。请再框选一个分子/文本/括号，或改用"结构美化"做分子内整理。')
  const horizontal = ['left', 'center', 'right'].includes(mode)
  const values = bounds.map((box) => horizontal ? [box.minX, box.maxX] : [box.minY, box.maxY])
  const minimum = Math.min(...values.map(([min]) => min))
  const maximum = Math.max(...values.map(([, max]) => max))
  const target = mode === 'left' || mode === 'top' ? minimum : mode === 'right' || mode === 'bottom' ? maximum : (minimum + maximum) / 2
  return bounds.map((box, index) => {
    const [min, max] = values[index]
    const current = mode === 'left' || mode === 'top' ? min : mode === 'right' || mode === 'bottom' ? max : (min + max) / 2
    const offset = target - current
    return { dx: horizontal ? offset : 0, dy: horizontal ? 0 : offset }
  })
}

export function distributionOffsets(bounds: ObjectBounds[], direction: 'horizontal' | 'vertical'): Array<{ dx: number; dy: number }> {
  if (bounds.length < 3) throw new Error('请至少框选 3 个独立对象（结构、文本或括号）再分布。')
  const horizontal = direction === 'horizontal'
  const ordered = bounds.map((box, index) => ({ index, min: horizontal ? box.minX : box.minY, max: horizontal ? box.maxX : box.maxY })).sort((a, b) => a.min - b.min)
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  const totalSize = ordered.reduce((sum, item) => sum + item.max - item.min, 0)
  const gap = (last.max - first.min - totalSize) / (ordered.length - 1)
  const offsets = bounds.map(() => ({ dx: 0, dy: 0 }))
  let next = first.min
  for (const [order, item] of ordered.entries()) {
    const target = order === 0 ? first.min : order === ordered.length - 1 ? last.min : next + gap
    const offset = target - item.min
    offsets[item.index] = { dx: horizontal ? offset : 0, dy: horizontal ? 0 : offset }
    next = target + item.max - item.min
  }
  return offsets
}
