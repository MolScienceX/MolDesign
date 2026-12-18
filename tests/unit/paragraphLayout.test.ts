import { describe, expect, it } from 'vitest'
import { KetSerializer } from 'ketcher-core'
import { paragraphAlignment, retainParagraphFormats } from '../../packages/core/src/ketcher/paragraphLayout'

const node = { type: 'text', boundingBox: { x: 2, y: -3, width: 4, height: 1 }, paragraphs: [{ parts: [{ text: 'abc', font: { size: 13 } }] }] }
const ket = JSON.stringify({ root: { nodes: [node] } })
const source = (format: number, alignment: string) => ({
  position: { x: 2, y: 3 }, content: JSON.stringify({ root: { type: 'root', children: [
    { type: 'paragraph', format: alignment, children: [{ type: 'text', format, text: 'abc', style: 'font-size:13px' }] },
  ] } }),
})

describe('canvas paragraph KET', () => {
  it('recognizes the historical numeric and the KET v2 alignment fields', () => {
    expect([1, 2, 3, 4, 'left', 'center', 'right', 'justify', ''].map(paragraphAlignment))
      .toEqual(['left', 'center', 'right', 'justify', 'left', 'center', 'right', 'justify', undefined])
  })
  it('preserves the standard alignment after repeated saves including explicit font sizes', () => {
    const once = retainParagraphFormats(ket, [source(0, 'center')])
    const serializer = new KetSerializer()
    const struct = serializer.deserialize(once)
    const again = retainParagraphFormats(serializer.serialize(struct), [...struct.texts.values()])
    const paragraph = JSON.parse(again).root.nodes[0].paragraphs[0]
    expect(paragraph).toEqual({ alignment: 'center', indent: 0, parts: [{ text: 'abc', font: { size: 13 } }] })
  })
  it('round-trips underlined text without addressing unrelated objects', () => {
    const original = source(8, 'right')
    const restored = new KetSerializer().deserialize(retainParagraphFormats(ket, [original])).texts.get(0)!
    expect(JSON.parse(restored.content)).toEqual(JSON.parse(original.content))
    expect(restored.position).toMatchObject(original.position)
    expect(retainParagraphFormats(ket, [{ ...original, position: { x: 5, y: 6 } }])).toBe(ket)
  })
  it('uses a Ketcher-readable text record for justified paragraphs', () => {
    const original = source(0, 'justify')
    const struct = new KetSerializer().deserialize(retainParagraphFormats(ket, [original]))
    expect(JSON.parse(struct.texts.get(0)!.content).root.children[0].format).toBe('justify')
  })
})
