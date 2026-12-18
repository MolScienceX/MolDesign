import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normalizeEquipment } from '../../packages/core/src/services/document/graphics'
import { EQUIPMENT_BY_KIND, EQUIPMENT_CATALOG } from '../../packages/core/src/services/document/equipmentCatalog'

describe('T08.1 equipment catalog', () => {
  it('lists the twelve unique kinds with stable dimensions', () => {
    expect(EQUIPMENT_CATALOG).toHaveLength(12)
    expect(new Set(EQUIPMENT_CATALOG.map((item) => item.kind)).size).toBe(12)
    for (const item of EQUIPMENT_CATALOG) {
      expect(EQUIPMENT_BY_KIND.get(item.kind)).toBe(item)
      expect(item.viewWidth).toBeGreaterThan(0)
      expect(item.viewHeight).toBeGreaterThan(0)
      expect(item.sourceMarkup).toContain('<path ')
      expect(item.modelWidth).toBeCloseTo(item.viewWidth / 100, 8)
      expect(item.modelHeight).toBeCloseTo(item.viewHeight / 100, 8)
    }
  })

  it('registers the real interfaces for all twelve approved definitions', () => {
    const joints = Object.fromEntries(EQUIPMENT_CATALOG.map((item) => [item.kind, item.joints]))
    expect(joints['beaker']).toHaveLength(0)
    expect(joints['test-tube']).toHaveLength(0)
    expect(joints['graduated-cylinder']).toHaveLength(0)
    expect(joints['hotplate']).toHaveLength(0)
    expect(joints['erlenmeyer-flask'][0]).toMatchObject({ id: 'joint-24-40-neck', type: '24/40', gender: 'female', x: 95, y: 34, dx: 0, dy: -1 })
    expect(joints['funnel'][0]).toMatchObject({ id: 'hose-8', type: 'hose-8', x: 95, y: 232, dx: 0, dy: 1 })
    expect(joints['condenser'].map((joint) => joint.id)).toEqual(['joint-24-40-left', 'joint-24-40-right', 'hose-8-upper', 'hose-8-lower'])
    expect(joints['condenser'].slice(2)).toMatchObject([
      { id: 'hose-8-upper', x: 260, y: 22, dx: 0, dy: -1 },
      { id: 'hose-8-lower', x: 80, y: 118, dx: 0, dy: 1 },
    ])
    const manifest = JSON.parse(readFileSync('packages/core/src/assets/equipment/interfaces.json', 'utf8'))
    expect(manifest.catalog).toEqual(EQUIPMENT_CATALOG.map(({ kind, joints }) => ({
      kind,
      joints: joints.map(({ id, type, gender, x, y, dx, dy }) => [id, type, gender, x, y, dx, dy]),
    })))
    expect(joints['separatory-funnel'].map((joint) => joint.id)).toEqual(['joint-24-40-top', 'stopcock-8'])
    expect(joints['dropping-funnel'].map((joint) => joint.id)).toEqual(['joint-24-40-top', 'stopcock-8'])
    expect(joints['three-neck-flask'].map((joint) => [joint.id, joint.x, joint.y])).toEqual([
      ['joint-24-40-center', 135, 56], ['joint-14-20-left', 54, 70], ['joint-14-20-right', 216, 70],
    ])
    expect(joints['round-bottom-flask'][0]).toMatchObject({ id: 'joint-24-40-neck', type: '24/40', gender: 'female', mates: ['distillation-head:joint-24-40-bottom'] })
    expect(joints['distillation-head'].map((joint) => joint.id)).toEqual(['joint-24-40-bottom', 'joint-14-20-top', 'joint-24-40-side'])
  })

  it.each(EQUIPMENT_CATALOG)('uses the complete local SVG with registered sockets for $kind', (item) => {
    const source = readFileSync(`packages/core/src/assets/equipment/${item.kind}.svg`, 'utf8')
    expect(source).toContain(`viewBox="0 0 ${item.viewWidth} ${item.viewHeight}"`)
    const inner = source.slice(source.indexOf('>', source.indexOf('<svg')) + 1, source.lastIndexOf('</svg>'))
    expect(item.sourceMarkup.replaceAll('\r\n', '\n')).toBe(inner.replaceAll('\r\n', '\n'))
    expect(inner).toContain(`data-equipment="${item.kind}"`)
    expect(inner).not.toMatch(/<(?:image|text|foreignObject|script|style|use)\b|href=|url\((?!#)/i)
    // The native Office renderer accepts Bézier segments but rejects elliptical arc commands.
    expect(inner).not.toMatch(/\sd="[^"]*[Aa]/)
    const ids = Array.from(inner.matchAll(/\sid="([^"]+)"/g), ([, id]) => id)
    expect(new Set(ids).size).toBe(ids.length)
    const fills = Array.from(inner.matchAll(/url\(#([^)]+)\)/g), ([, id]) => id)
    expect(fills.length).toBeGreaterThan(0)
    for (const id of new Set(fills)) expect(ids).toContain(id)

    const mouths = inner.match(/<g\s[^>]*data-joint-type="[^>]+>/g) ?? []
    expect(mouths).toHaveLength(item.joints.length)
    for (const joint of item.joints) {
      const mouth = mouths.find((tag) => tag.includes(`id="${joint.id}"`))
      expect(mouth).toContain(`data-joint-type="${joint.type}"`)
      expect(mouth).toContain(`data-joint-gender="${joint.gender}"`)
      expect(mouth).toContain(`data-joint-center="${joint.x} ${joint.y}"`)
      expect(mouth).toContain(`data-joint-direction="${joint.dx} ${joint.dy}"`)
      expect(mouth).toContain(`data-joint-accept-radius="${joint.acceptRadius}"`)
      expect(mouth).toContain(`data-joint-accept-angle-deg="${joint.acceptAngleDeg}"`)
      if (joint.mates) expect(mouth).toContain(`data-joint-mates="${joint.mates.join(' ')}"`)
    }
  })

  it('uses the approved source SVG markup for the two detailed assets', () => {
    const flask = EQUIPMENT_BY_KIND.get('round-bottom-flask')!
    const head = EQUIPMENT_BY_KIND.get('distillation-head')!
    expect(flask.sourceMarkup).toContain('<ellipse')
    expect((flask.sourceMarkup.match(/<ellipse/g) ?? []).length).toBe(2)
    expect((head.sourceMarkup.match(/<ellipse/g) ?? []).length).toBe(4)
    expect(flask.sourceMarkup).toContain('neck-socket-lip')
    expect(head.sourceMarkup).toContain('side-joint-collar')
    expect(flask.joints[0].mates).toEqual(['distillation-head:joint-24-40-bottom'])
  })

  it('keeps the corrected joint metadata for the two detailed assets', () => {
    expect(EQUIPMENT_BY_KIND.get('round-bottom-flask')?.joints).toMatchObject([
      { id: 'joint-24-40-neck', type: '24/40', gender: 'female', x: 120, y: 80, dx: 0, dy: -1 },
    ])
    expect(EQUIPMENT_BY_KIND.get('distillation-head')?.joints).toMatchObject([
      { id: 'joint-24-40-bottom', type: '24/40', gender: 'male', x: 140, y: 340, dx: 0, dy: 1 },
      { id: 'joint-14-20-top', type: '14/20', gender: 'female', x: 140, y: 34, dx: 0, dy: -1 },
      { id: 'joint-24-40-side', type: '24/40', gender: 'male', x: 258, y: 222, dx: 1, dy: 0 },
    ])
  })

  it('normalizes scale and angle without moving the local origin', () => {
    expect(normalizeEquipment({ id: 'e1', kind: 'beaker', x: 4, y: 5, scale: 1, angle: 0 })).toMatchObject({ x: 4, y: 5, scale: 1, angle: 0 })
    expect(normalizeEquipment({ id: 'e2', kind: 'beaker', x: 4, y: 5, scale: 0, angle: -15 })).toMatchObject({ scale: 0.1, angle: 345 })
    expect(normalizeEquipment({ id: 'e3', kind: 'beaker', x: 4, y: 5, scale: 99, angle: 375 })).toMatchObject({ scale: 8, angle: 15 })
  })
})
