import { Action, CoordinateTransformation, fromMultipleMove, Vec2, type Ketcher } from 'ketcher-core'
import { alignmentOffsets, distributionOffsets, type AlignMode, type ObjectBounds } from '../services/canvas/alignmentGeometry'
import { rotatedAabb, type BracketObject } from '../services/document/graphics'
import type { EntityRef } from './editorAdapter'

interface AlignObject extends ObjectBounds {
  atoms: number[]
  textId?: number
  bracket?: BracketObject
}

function textValue(content: string): string {
  try {
    const values: string[] = []
    const visit = (node: Record<string, unknown>) => {
      if (node.type === 'text') values.push(String(node.text ?? ''))
      if (Array.isArray(node.children)) node.children.forEach((child) => visit(child as Record<string, unknown>))
    }
    visit(JSON.parse(content).root)
    return values.join('')
  } catch {
    return content
  }
}

function selectedObjects(ketcher: Ketcher, selection: EntityRef, brackets: BracketObject[]): AlignObject[] {
  const struct = ketcher.editor.struct()
  const selected = new Set(selection.atoms ?? [])
  const adjacency = new Map<number, number[]>()
  for (const bond of struct.bonds.values()) {
    if (!selected.has(bond.begin) || !selected.has(bond.end)) continue
    adjacency.set(bond.begin, [...(adjacency.get(bond.begin) ?? []), bond.end])
    adjacency.set(bond.end, [...(adjacency.get(bond.end) ?? []), bond.begin])
  }
  const visited = new Set<number>()
  const objects: AlignObject[] = []
  for (const id of selected) {
    if (visited.has(id)) continue
    const queue = [id]
    const atoms: number[] = []
    while (queue.length) {
      const current = queue.shift()!
      if (visited.has(current)) continue
      visited.add(current)
      atoms.push(current)
      queue.push(...(adjacency.get(current) ?? []))
    }
    const points = atoms.flatMap((atom) => struct.atoms.get(atom)?.pp ? [struct.atoms.get(atom)!.pp] : [])
    objects.push({
      atoms, minX: Math.min(...points.map((p) => p.x)), maxX: Math.max(...points.map((p) => p.x)),
      minY: Math.min(...points.map((p) => p.y)), maxY: Math.max(...points.map((p) => p.y)),
    })
  }
  for (const id of selection.texts ?? []) {
    const text = struct.texts.get(id)
    if (!text) continue
    const value = textValue(text.content)
    const view = CoordinateTransformation.modelToView(text.position, ketcher.editor.render)
    const client = ketcher.editor.render.clientArea.getBoundingClientRect()
    const rendered = [...document.querySelectorAll<SVGTextElement>('.editor-tab-content.active text')].find((element) => {
      const box = element.getBoundingClientRect()
      return Math.abs(box.left - client.left - view.x) <= 6 && Math.abs(box.bottom - client.top - view.y) <= 6
    })
    const scale = Math.max(1, ketcher.editor.render.options.microModeScale)
    const fontSize = Number((ketcher.editor as unknown as { getOptions?: () => { fontsz?: number } }).getOptions?.()?.fontsz ?? 30)
    // 找不到渲染节点时按字号估算：fontsz 是 canvas 像素，除以 microModeScale 得模型单位
    const width = rendered ? rendered.getBoundingClientRect().width / scale : Math.max(0.2, value.length * (fontSize / scale) * 0.55)
    const height = rendered ? rendered.getBoundingClientRect().height / scale : Math.max(0.2, fontSize / scale)
    objects.push({ atoms: [], textId: id, minX: text.position.x, maxX: text.position.x + width, minY: text.position.y - height, maxY: text.position.y })
  }
  for (const bracket of brackets) {
    // 旋转后的括号用旋转 AABB，否则对齐会把斜放的括号当成未旋转
    const box = rotatedAabb(bracket)
    objects.push({ atoms: [], bracket, minX: box.minX, maxX: box.maxX, minY: box.minY, maxY: box.maxY })
  }
  return objects
}

export type Arrangement = { align: AlignMode } | { distribute: 'horizontal' | 'vertical' }

export function arrangeObjects(ketcher: Ketcher, selection: EntityRef, brackets: BracketObject[], mode: Arrangement) {
  const objects = selectedObjects(ketcher, selection, brackets)
  const offsets = 'align' in mode ? alignmentOffsets(objects, mode.align) : distributionOffsets(objects, mode.distribute)
  const action = new Action()
  const moved = new Map<string, BracketObject>()
  objects.forEach((object, index) => {
    const { dx, dy } = offsets[index]
    if (object.atoms.length > 0 || object.textId !== undefined) {
      action.mergeWith(fromMultipleMove(ketcher.editor.render.ctab, {
        atoms: object.atoms,
        texts: object.textId === undefined ? [] : [object.textId],
      }, new Vec2(dx, dy)))
    }
    const b = object.bracket
    if (b) moved.set(b.id, { ...b, x1: b.x1 + dx, x2: b.x2 + dx, y1: b.y1 + dy, y2: b.y2 + dy })
  })
  return { action, moved }
}
