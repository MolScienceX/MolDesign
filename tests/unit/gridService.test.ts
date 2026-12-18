import { describe, expect, it } from 'vitest'
import { gridPaths, syncGrid } from '../../packages/core/src/services/canvas/gridService'

function fakeElement() {
  return {
    attributes: {} as Record<string, string>,
    children: [] as unknown[],
    removed: false,
    setAttribute(name: string, value: string) { this.attributes[name] = value },
    replaceChildren(...children: unknown[]) { this.children = children },
    remove() { this.removed = true },
  }
}

describe('模型坐标网格', () => {
  it('粗线与细网格共用坐标，竖向 16 格、横向 8 格', () => {
    const paths = gridPaths({ minX: 0, minY: 0, maxX: 25.6, maxY: 12.8 })
    expect(paths.major).toContain('M0 -1.6V14.4')
    expect(paths.major).toContain('M25.6 -1.6V14.4')
    expect(paths.major).toContain('M-1.6 0H27.200000000000003')
    expect(paths.major).toContain('M-1.6 12.8H27.200000000000003')
    expect(paths.minor).not.toContain('M0 -1.6V14.4')
    expect(paths.minor).not.toContain('M-1.6 0H27.200000000000003')
  })

  it('按开关注入最底层 SVG 组并移除', () => {
    let group: ReturnType<typeof fakeElement> | undefined
    const paper = {
      firstChild: null,
      ownerDocument: { createElementNS: () => fakeElement() },
      querySelector: () => group,
      insertBefore: (element: ReturnType<typeof fakeElement>) => { group = element },
    }
    const bounds = { minX: 0, minY: 0, maxX: 16, maxY: 8 }
    syncGrid(paper as unknown as SVGSVGElement, true, bounds, 40)
    expect(group?.attributes['data-testid']).toBe('mold-grid')
    // 只做模型→canvas 缩放；平移交给 SVG viewBox（与结构同一坐标系）
    expect(group?.attributes.transform).toBe('scale(40)')
    expect(group?.children).toHaveLength(2)
    syncGrid(paper as unknown as SVGSVGElement, false, bounds, 40)
    expect(group?.removed).toBe(true)
  })
})
