// 仅供自动化测试构造真实的编辑器输入，应用入口和适配层索引均不引用。
import {
  Atom, Bond, ChemicalMimeType, CoordinateTransformation, ElementColor, FormatterFactory,
  Generics, KetSerializer, RxnArrow, RxnArrowMode, RxnPlus, SGroup, Struct, Vec2,
  fromAtomsAttrs, type Ketcher,
} from 'ketcher-core'

export const fixture = {
  empty: () => new Struct(),
  atom: (data: ConstructorParameters<typeof Atom>[0]) => new Atom(data),
  bond: (data: ConstructorParameters<typeof Bond>[0]) => new Bond(data),
  point: (x: number, y: number) => new Vec2(x, y),
  arrow: (start: number, end: number) => new RxnArrow({
    mode: RxnArrowMode.OpenAngle, pos: [new Vec2(start, 0), new Vec2(end, 0)],
  }),
  plus: (x: number, y: number) => new RxnPlus({ pp: new Vec2(x, y) }),
  group: (type: string) => new SGroup(type),
  bondTypes: { ...Bond.PATTERN.TYPE },
  stereo: { ...Bond.PATTERN.STEREO },
  ketFormat: ChemicalMimeType.KET,
  serialize: (struct: Struct) => new KetSerializer().serialize(struct),
  deserialize: (ket: string) => new KetSerializer().deserialize(ket),
  genericLabels: () => JSON.parse(JSON.stringify(Generics)) as unknown,
  color: (symbol: keyof typeof ElementColor) => ElementColor[symbol],
}

export function delayFixtureParsing(parse: () => Promise<Struct>) {
  const original = FormatterFactory.prototype.create
  FormatterFactory.prototype.create = function () {
    FormatterFactory.prototype.create = original
    return { getStructureFromStringAsync: parse } as unknown as ReturnType<typeof original>
  }
  return () => { FormatterFactory.prototype.create = original }
}

export function atomPosition(editor: Ketcher['editor'], id: number) {
  const { x, y } = CoordinateTransformation.modelToView(editor.struct().atoms.get(id)!.pp, editor.render)
  return { x, y }
}

export function changeAtomToNitrogen(editor: Ketcher['editor'], id: number) {
  editor.update(fromAtomsAttrs(editor.render.ctab, [id], { label: 'N' }, false))
}
