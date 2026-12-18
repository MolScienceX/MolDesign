// upstream-assumption: A-28
import type { Ketcher } from 'ketcher-core'
import { nominalRenderOptions, pickDocumentStyle } from '../../../../shared/preferences'
import { markNominalFont } from './nominalFont'

type Options = Record<string, unknown>
type EngineRender = Ketcher['editor']['render']

/**
 * 结构式美化的排版请求随这个编辑器自己的 serverSettings 发出。引擎的界面层会不时把全局设置重新写进这个字段，
 * 所以在发请求之前按这个编辑器当前的图稿样式写入键长和反应组分边距，其余服务端设置不动。
 */
export function applyLayoutSettings(ketcher: Ketcher): void {
  const editor = ketcher.editor
  const style = (editor.render?.userOptions ?? {}) as Options
  const names: Array<[string, string]> = [
    ['bondLength', 'bond-length'], ['bondLengthUnit', 'bond-length-unit'],
    ['reactionComponentMarginSize', 'reaction-component-margin-size'], ['reactionComponentMarginSizeUnit', 'reaction-component-margin-size-unit'],
  ]
  const settings = Object.fromEntries(names.filter(([key]) => style[key] !== undefined).map(([key, name]) => [name, style[key]]))
  editor.serverSettings = { ...editor.serverSettings, ...settings }
}

/** 让引擎自己的 Render 按这组用户选项算出全部像素值和派生值：在一个不挂到页面上的容器里建一个临时实例，读完就移除。 */
function engineOptionsFor(render: EngineRender): Options {
  const RenderClass = render.constructor as new (clientArea: HTMLElement, options: Options) => { options: Options; paper: { remove(): void } }
  const scratch = new RenderClass(render.clientArea.ownerDocument.createElement('div'), { ...render.userOptions })
  scratch.paper.remove()
  return scratch.options
}

/**
 * 把图稿样式交给一个标签自己的编辑器，只动这一个实例：样式键写进它的渲染选项，像素值由引擎的 Render 按这组选项算出，
 * 然后强制重画并保持视口的模型中心。结构、编号、撤销栈和选区都不动。
 * 不调用 editor.setOptions：它会把设置交给引擎的全局设置服务，每个标签的编辑器随后都按同一份设置重建画布。
 * host 是应用自己承载这个编辑器的容器，重画之前按最终的渲染选项打上或去掉标称字号的标记。
 */
export function applyEditorOptions(ketcher: Ketcher, patch: Options, host?: Element): void {
  const editor = ketcher.editor
  const render = editor.render
  if (!render) return
  const style = pickDocumentStyle(patch)
  const current = render.userOptions as Options
  const next = { ...current, ...style }
  const changed = Object.entries(style).some(([key, value]) => current[key] !== value)
  if (changed) render.updateOptions(JSON.stringify(style))
  if (!changed || !render.viewBox) {
    if (host) markNominalFont(host, render.options)
    return
  }
  const scale = render.options.microModeScale
  const viewCenter = scale > 0 && !editor.struct().isBlank()
    ? { x: (render.viewBox.minX + render.viewBox.width / 2) / scale, y: (render.viewBox.minY + render.viewBox.height / 2) / scale }
    : null
  const { zoom: _zoom, offset: _offset, ...derived } = engineOptionsFor(render)
  const nominal = nominalRenderOptions(next)
  const options = render.options as unknown as Options
  Object.assign(options, derived, nominal)
  if (nominal.bondThicknessInPx !== undefined) options.lineattr = { ...(options.lineattr as Options), 'stroke-width': nominal.bondThicknessInPx }
  if (host) markNominalFont(host, options)
  render.update(true)
  if (viewCenter && render.viewBox.width > 0 && render.viewBox.height > 0) {
    const nextScale = render.options.microModeScale
    render.setViewBox((box) => ({ ...box, minX: viewCenter.x * nextScale - box.width / 2, minY: viewCenter.y * nextScale - box.height / 2 }))
  }
}
