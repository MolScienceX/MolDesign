export const GRID_MODEL_SPACING = 1.6

export interface GridBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function gridPaths(bounds: GridBounds): { minor: string; major: string } {
  const spacing = GRID_MODEL_SPACING
  const minX = Math.floor(bounds.minX / spacing) - 1
  const maxX = Math.ceil(bounds.maxX / spacing) + 1
  const minY = Math.floor(bounds.minY / spacing) - 1
  const maxY = Math.ceil(bounds.maxY / spacing) + 1
  const minor: string[] = []
  const major: string[] = []
  for (let index = minX; index <= maxX; index++) {
    const target = index % 16 === 0 ? major : minor
    target.push(`M${index * spacing} ${minY * spacing}V${maxY * spacing}`)
  }
  for (let index = minY; index <= maxY; index++) {
    const target = index % 8 === 0 ? major : minor
    target.push(`M${minX * spacing} ${index * spacing}H${maxX * spacing}`)
  }
  return { minor: minor.join(''), major: major.join('') }
}

/**
 * 网格与结构共用同一坐标系：paper 的 SVG viewBox 就是 canvas 坐标（模型坐标 × microModeScale），
 * 因此网格只需要 `scale(microModeScale)`，平移交给 viewBox——不要再乘 zoom 或减 viewBox.min，
 * 否则拖动时网格会按另一套速度移动（用户报告的"网格与结构分离"）。
 */
export function syncGrid(paper: SVGSVGElement, enabled: boolean, bounds: GridBounds, scale: number): void {
  let group = paper.querySelector<SVGGElement>(':scope > g.mold-grid')
  if (!enabled) {
    group?.remove()
    return
  }
  if (!group) {
    group = paper.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g')
    group.setAttribute('class', 'mold-grid')
    group.setAttribute('data-testid', 'mold-grid')
    paper.insertBefore(group, paper.firstChild)
  }
  group.setAttribute('transform', `scale(${scale})`)
  const paths = gridPaths(bounds)
  const minor = paper.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path')
  minor.setAttribute('class', 'mold-grid-minor')
  minor.setAttribute('d', paths.minor)
  const major = paper.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path')
  major.setAttribute('class', 'mold-grid-major')
  major.setAttribute('d', paths.major)
  group.replaceChildren(minor, major)
}
