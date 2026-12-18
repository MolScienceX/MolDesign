import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Ketcher } from '../../packages/core/src/ketcher'
import { applyEditorOptions, applyLayoutSettings } from '../../packages/core/src/ketcher/editorOptions'
import {
  markNominalFont, NOMINAL_FONT_ATTRIBUTE, NOMINAL_FONT_SELECTOR, NOMINAL_FONT_SIZE, ROUNDED_FONT_SIZE, writeNominalFontSizes,
} from '../../packages/core/src/ketcher/nominalFont'
import { convertRenderOptions } from '../../packages/core/src/ketcher/renderOptions'
import { ACS_1996_DOCUMENT_STYLE, LEGACY_DOCUMENT_STYLE, nominalRenderOptions, pickDocumentStyle } from '../../shared/preferences'

type Options = Record<string, unknown>
interface ViewBox { minX: number; minY: number; width: number; height: number }

const legacy: Options = { ...LEGACY_DOCUMENT_STYLE }
const acs: Options = { ...LEGACY_DOCUMENT_STYLE, ...ACS_1996_DOCUMENT_STYLE }
const { preset: _preset, ...unmarkedAcs } = acs

function fakeHost() {
  const attributes = new Set<string>()
  return {
    attributes,
    toggleAttribute(name: string, force?: boolean) {
      if (force) attributes.add(name)
      else attributes.delete(name)
      return attributes.has(name)
    },
  }
}

/**
 * 按 Ketcher 3.21.0 的 Editor/Render 契约做的替身。Render 构造时从带单位的键算出整数像素值；updateOptions 只合并选项，
 * 不重算像素值也不重画；update(true) 强制重画。Editor.setOptions 会把设置交给全局设置服务，Editor.options(value) 会重建
 * Render 并替换结构：应用样式时两者都不该被调用。
 */
function fakeKetcher(initial: Options, viewBox: ViewBox | undefined = { minX: 100, minY: 50, width: 800, height: 600 }, blank = false) {
  const calls = { renders: 0, scratchRemoved: 0, redraws: [] as Array<{ force: boolean; marked: boolean }>, setOptions: 0, engineRebuilds: 0, structReplaced: 0, selectionChanges: 0 }
  const host = fakeHost()
  const px = (value: unknown, unit: unknown) => Math.round(Number(value) * (unit === 'pt' ? 4 / 3 : 1))
  class FakeRender {
    userOpts: Options
    options: Options
    viewBox: ViewBox | undefined
    clientArea = { ownerDocument: { createElement: () => ({}) } }
    paper = { remove: () => { calls.scratchRemoved += 1 } }
    ctab = { molecule: { id: 'struct', isBlank: () => blank } }

    constructor(_clientArea: unknown, userOptions: Options) {
      calls.renders += 1
      const scale = px(userOptions.bondLength, userOptions.bondLengthUnit)
      const width = px(userOptions.bondThickness, userOptions.bondThicknessUnit)
      this.userOpts = userOptions
      this.options = {
        ...userOptions, zoom: 1, offset: 'fresh', microModeScale: scale, lineWidth: scale / 20,
        fontszInPx: px(userOptions.fontsz, userOptions.fontszUnit), fontszsubInPx: px(userOptions.fontszsub, userOptions.fontszsubUnit),
        bondThicknessInPx: width, bondSpacingInPx: scale * Number(userOptions.bondSpacing) / 100, bondSpace: scale * Number(userOptions.bondSpacing) / 100,
        lineattr: { stroke: '#000', 'stroke-width': width, 'stroke-linecap': 'round' },
      }
    }

    get userOptions() { return this.userOpts }
    updateOptions(json: string) {
      const patch = JSON.parse(json) as Options
      this.userOpts = { ...this.userOpts, ...patch }
      this.options = { ...this.options, ...patch }
    }

    update(force: boolean) { calls.redraws.push({ force, marked: host.attributes.has(NOMINAL_FONT_ATTRIBUTE) }) }
    setViewBox(next: (current: ViewBox) => ViewBox) { this.viewBox = next(this.viewBox!) }
  }
  class FakeEditor {
    render = new FakeRender(null, initial)
    serverSettings: Options = { 'smart-layout': true, 'bond-length': 40, 'bond-length-unit': 'px' }
    selected: unknown = { atoms: [0] }

    options(value?: Options) {
      if (arguments.length === 0) return this.render.options
      calls.engineRebuilds += 1
      return this.render.options
    }

    struct(value?: unknown) {
      if (arguments.length === 0) return this.render.ctab.molecule
      calls.structReplaced += 1
      return value
    }

    setOptions() { calls.setOptions += 1 }
    selection(value?: unknown) {
      if (arguments.length === 0) return this.selected
      calls.selectionChanges += 1
      return value
    }
  }
  const editor = new FakeEditor()
  editor.render.viewBox = viewBox
  Object.assign(editor.render.options, { zoom: 1.5, offset: 'live' })
  calls.renders = 0
  return { ketcher: { editor } as unknown as Ketcher, editor, calls, host: host as unknown as Element, marks: host.attributes }
}

describe('图稿样式只交给当前标签的编辑器', () => {
  it('不走引擎的全局设置入口，不重建编辑器的 Render，也不替换引擎对象上的方法', () => {
    const { ketcher, editor, calls } = fakeKetcher(legacy)
    const render = editor.render
    const methods = { options: editor.options, struct: editor.struct, setOptions: editor.setOptions, update: render.update, updateOptions: render.updateOptions }
    applyEditorOptions(ketcher, unmarkedAcs)

    expect(calls).toMatchObject({ setOptions: 0, engineRebuilds: 0, structReplaced: 0, selectionChanges: 0 })
    expect(editor.render).toBe(render)
    expect({ options: editor.options, struct: editor.struct, setOptions: editor.setOptions, update: render.update, updateOptions: render.updateOptions }).toEqual(methods)
    expect(Object.keys(editor).filter((key) => typeof (editor as unknown as Options)[key] === 'function')).toEqual([])
    expect(editor.selection()).toEqual({ atoms: [0] })
  })

  it('样式键写进渲染选项，像素值取引擎按这组选项算出的结果，缩放和偏移保留，然后强制重画一次', () => {
    const { ketcher, editor, calls } = fakeKetcher(legacy)
    applyEditorOptions(ketcher, unmarkedAcs)

    expect(editor.render.userOptions).toMatchObject(unmarkedAcs)
    expect(editor.render.options).toMatchObject({ microModeScale: 19, fontszInPx: 13, bondThicknessInPx: 1, zoom: 1.5, offset: 'live' })
    expect(calls.renders).toBe(1)
    expect(calls.scratchRemoved).toBe(1)
    expect(calls.redraws).toEqual([{ force: true, marked: false }])
  })

  it('重画后视口保持原来的模型中心', () => {
    const { ketcher, editor } = fakeKetcher(legacy)
    const center = { x: (100 + 400) / 40, y: (50 + 300) / 40 }
    applyEditorOptions(ketcher, unmarkedAcs)

    expect(editor.render.viewBox).toEqual({ minX: center.x * 19 - 400, minY: center.y * 19 - 300, width: 800, height: 600 })
  })

  it('空白画布不移动视口', () => {
    const { ketcher, editor } = fakeKetcher(legacy, undefined, true)
    applyEditorOptions(ketcher, unmarkedAcs)

    expect(editor.render.viewBox).toEqual({ minX: 100, minY: 50, width: 800, height: 600 })
  })

  it('样式没有变化时不重画', () => {
    const { ketcher, editor, calls } = fakeKetcher(legacy)
    applyEditorOptions(ketcher, unmarkedAcs)
    const options = { ...editor.render.options }
    applyEditorOptions(ketcher, unmarkedAcs)

    expect(calls.redraws).toHaveLength(1)
    expect(calls.renders).toBe(1)
    expect(editor.render.options).toEqual(options)
  })

  it('只传一项时其余样式不变', () => {
    const { ketcher, editor } = fakeKetcher(legacy)
    applyEditorOptions(ketcher, unmarkedAcs)
    applyEditorOptions(ketcher, { showStereoFlags: true })

    expect(editor.render.userOptions).toMatchObject({ ...unmarkedAcs, showStereoFlags: true })
    expect(editor.render.options.microModeScale).toBe(19)
  })

  it('结构式美化发请求前按这个编辑器的样式写入键长和边距，其余服务端设置不动', () => {
    const { ketcher, editor } = fakeKetcher(legacy)
    applyEditorOptions(ketcher, acs)
    expect(editor.serverSettings).toEqual({ 'smart-layout': true, 'bond-length': 40, 'bond-length-unit': 'px' })
    applyLayoutSettings(ketcher)

    expect(editor.serverSettings).toEqual({
      'smart-layout': true, 'bond-length': 14.4, 'bond-length-unit': 'pt',
      'reaction-component-margin-size': 1.6, 'reaction-component-margin-size-unit': 'pt',
    })
  })

  it('渲染器还没有视口时只记下样式', () => {
    const { ketcher, editor, calls } = fakeKetcher(legacy, undefined)
    editor.render.viewBox = undefined
    applyEditorOptions(ketcher, unmarkedAcs)

    expect(editor.render.userOptions).toMatchObject(unmarkedAcs)
    expect(calls.redraws).toEqual([])
  })
})

describe('ACS 1996 来源的图稿逐项按标称值渲染', () => {
  it('取值未改时键长、线宽、字号和上下标字号都给标称像素值', () => {
    expect(nominalRenderOptions(acs)).toEqual({
      microModeScale: 19.2, bondSpacingInPx: 3.456, bondSpace: 3.456, bondThicknessInPx: 0.8, lineWidth: 0.8,
      fontszInPx: 13.3333, atomSelectionPlateRadius: 13.3333, fontRLabel: 13.3333 * 1.2, fontRLogic: 13.3333 * 0.7,
      fontszsubInPx: 13.3333, subFontSize: 13.3333,
    })
  })

  it('只改一项时那一项交给引擎换算，其余各项仍是标称值', () => {
    const keys = (style: Options) => Object.keys(nominalRenderOptions(style)).sort()
    expect(keys({ ...acs, bondLength: 30.5 })).toEqual(['atomSelectionPlateRadius', 'bondThicknessInPx', 'fontRLabel', 'fontRLogic', 'fontszInPx', 'fontszsubInPx', 'lineWidth', 'subFontSize'])
    expect(nominalRenderOptions({ ...acs, bondThickness: 1.5, bondThicknessUnit: 'px' })).toMatchObject({ microModeScale: 19.2, fontszInPx: 13.3333 })
    expect(nominalRenderOptions({ ...acs, bondThickness: 1.5, bondThicknessUnit: 'px' })).not.toHaveProperty('bondThicknessInPx')
    expect(nominalRenderOptions({ ...acs, fontsz: 12 })).toMatchObject({ microModeScale: 19.2, bondThicknessInPx: 0.8, fontszsubInPx: 13.3333 })
    expect(nominalRenderOptions({ ...acs, fontsz: 12 })).not.toHaveProperty('fontszInPx')
    expect(nominalRenderOptions({ ...acs, bondSpacing: 25 })).toMatchObject({ microModeScale: 19.2, bondSpace: 4.8 })
  })

  it('没有预设标记的旧稿和历史自定义稿不给标称值，即使参数与 ACS 相同', () => {
    expect(nominalRenderOptions(unmarkedAcs)).toEqual({})
    expect(nominalRenderOptions({ ...acs, preset: 'custom' })).toEqual({})
    expect(nominalRenderOptions(legacy)).toEqual({})
  })

  it('改过取值的 ACS 图稿仍保留来源标记', () => {
    expect(pickDocumentStyle({ ...ACS_1996_DOCUMENT_STYLE, bondLength: 30.5 }).preset).toBe('acs-1996')
  })

  it('离屏渲染的选项：标称的项去掉带单位的来源键，其余项由引擎取整', () => {
    const all = convertRenderOptions(acs) as unknown as Options
    expect(all).toMatchObject({ microModeScale: 19.2, fontszInPx: 13.3333, fontszsubInPx: 13.3333, bondThicknessInPx: 0.8, bondSpacingInPx: 3.456 })
    for (const key of ['bondLength', 'bondLengthUnit', 'bondThickness', 'bondThicknessUnit', 'fontsz', 'fontszUnit', 'fontszsub', 'fontszsubUnit']) expect(all).not.toHaveProperty(key)

    const longBond = convertRenderOptions({ ...acs, bondLength: 30.5 }) as unknown as Options
    expect(longBond).toMatchObject({ bondLength: 30.5, bondLengthUnit: 'pt', microModeScale: 41, fontszInPx: 13.3333, bondThicknessInPx: 0.8 })
    expect(longBond.bondSpacingInPx).toBeCloseTo(41 * 0.18, 6)

    expect(convertRenderOptions({ ...acs, bondThickness: 1.5, bondThicknessUnit: 'px' })).toMatchObject({ microModeScale: 19.2, bondThicknessInPx: 2, fontszInPx: 13.3333 })
    expect(convertRenderOptions({ ...acs, fontsz: 12 })).toMatchObject({ microModeScale: 19.2, bondThicknessInPx: 0.8, fontszInPx: 16, fontszsubInPx: 13.3333 })
    expect(convertRenderOptions(unmarkedAcs)).toMatchObject({ microModeScale: 19, fontszInPx: 13, bondThicknessInPx: 1 })
    expect(convertRenderOptions({ ...legacy, bondLength: 30, bondThickness: 1.5 })).toMatchObject({ microModeScale: 30, bondThicknessInPx: 2 })
  })

  it('画布：先是全部标称值，只改键长后键长由引擎取整、线宽和字号不变，换成旧稿样式后全部由引擎取整', () => {
    const { ketcher, editor } = fakeKetcher(legacy)
    applyEditorOptions(ketcher, acs)
    expect(editor.render.options).toMatchObject({ microModeScale: 19.2, bondSpace: 3.456, fontszInPx: 13.3333, fontszsubInPx: 13.3333, bondThicknessInPx: 0.8, lineWidth: 0.8 })
    expect(editor.render.options.lineattr).toEqual({ stroke: '#000', 'stroke-width': 0.8, 'stroke-linecap': 'round' })

    applyEditorOptions(ketcher, { ...acs, bondLength: 30.5 })
    expect(editor.render.options).toMatchObject({ microModeScale: 41, bondSpace: 41 * 0.18, fontszInPx: 13.3333, bondThicknessInPx: 0.8 })
    expect(editor.render.options.lineattr).toMatchObject({ 'stroke-width': 0.8 })

    applyEditorOptions(ketcher, { ...legacy, bondLength: 30, bondThickness: 1.5 })
    expect(editor.render.options).toMatchObject({ microModeScale: 30, lineWidth: 1.5, fontszInPx: 13, bondThicknessInPx: 2 })
    expect(editor.render.options.lineattr).toMatchObject({ 'stroke-width': 2 })
  })
})

describe('ACS 1996 标称字号的标记', () => {
  it('字号或上下标字号是标称值时打标记；另一项改成别的值、取整后也是 13 px 时不打', () => {
    const host = fakeHost()
    const mark = (fontszInPx: number, fontszsubInPx: number) => markNominalFont(host as unknown as Element, { fontszInPx, fontszsubInPx })
    expect(mark(13.3333, 13.3333)).toBe(true)
    expect([...host.attributes]).toEqual([NOMINAL_FONT_ATTRIBUTE])
    expect(mark(16, 13.3333)).toBe(true)
    expect(mark(13.3333, 9)).toBe(true)
    expect(mark(13.3333, 13)).toBe(false)
    expect(mark(13, 13)).toBe(false)
    expect(mark(18, 12)).toBe(false)
    expect([...host.attributes]).toEqual([])
  })

  it('交样式给画布时在重画之前给标签自己的容器打标记，换成旧稿样式时先去掉', () => {
    const { ketcher, calls, host, marks } = fakeKetcher(legacy)
    applyEditorOptions(ketcher, acs, host)
    applyEditorOptions(ketcher, { ...acs, bondLength: 30.5 }, host)
    applyEditorOptions(ketcher, legacy, host)

    expect(calls.redraws).toEqual([{ force: true, marked: true }, { force: true, marked: true }, { force: true, marked: false }])
    expect(marks.has(NOMINAL_FONT_ATTRIBUTE)).toBe(false)
  })

  it('样式表只选中取整成 13 px 的结构标签，不选文字对象，显示成换算出的标称字号', () => {
    expect([ROUNDED_FONT_SIZE, NOMINAL_FONT_SIZE]).toEqual(['13px', '13.3333px'])
    expect(NOMINAL_FONT_SELECTOR).toBe("text[font-size='13px']:not([data-text-id]):not([text-anchor='start'])")
    const css = readFileSync('packages/core/src/styles/editor-layout.css', 'utf8')
    expect(css.replace(/\s+/g, ' ')).toContain(`[${NOMINAL_FONT_ATTRIBUTE}] ${NOMINAL_FONT_SELECTOR} { font-size: ${NOMINAL_FONT_SIZE} !important; }`)
  })

  it('导出前按同一个选择器把标称字号写到结构标签上', () => {
    const label = { size: '13px', style: { fontSize: '13px' }, setAttribute(_name: string, value: string) { this.size = value } }
    const root = { selector: '', querySelectorAll(selector: string) { this.selector = selector; return [label] } }
    writeNominalFontSizes(root as unknown as ParentNode)

    expect(root.selector).toBe(NOMINAL_FONT_SELECTOR)
    expect([label.size, label.style.fontSize]).toEqual(['13.3333px', '13.3333px'])
  })
})
