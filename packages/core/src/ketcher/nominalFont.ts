// upstream-assumption: A-29
import { ACS_1996_DOCUMENT_STYLE, nominalRenderOptions } from '../../../../shared/preferences'

const NOMINAL_FONT_PX = Number(nominalRenderOptions(ACS_1996_DOCUMENT_STYLE).fontszInPx)

/** 引擎画文字用的 Raphael 把字号取整后写到节点上：13.3333 px（Arial 10 pt）落成 13 px。 */
export const ROUNDED_FONT_SIZE = `${Math.trunc(NOMINAL_FONT_PX)}px`
export const NOMINAL_FONT_SIZE = `${NOMINAL_FONT_PX}px`

/** editor-layout.css 对带这个标记的容器里的结构标签按 13.3333 px 显示，引擎量标签、截键和排上下标时读到的已是标称字号。 */
export const NOMINAL_FONT_ATTRIBUTE = 'data-nominal-font'

/**
 * 取整后是 13 px 的结构标签。文字对象不算：引擎给它的节点写 text-anchor="start"，量宽度之前再写上 data-text-id，
 * 它的字号要么是用户单独设的，要么沿用引擎换算，都不按图稿的标称字号改。
 */
export const NOMINAL_FONT_SELECTOR = `text[font-size='${ROUNDED_FONT_SIZE}']:not([data-text-id]):not([text-anchor='start'])`

/**
 * 渲染前按最终交给引擎的渲染选项给容器打标记或去掉标记，返回是否打了标记。
 * 字号或上下标字号有一项是标称值才打；另一项改成了别的值、取整后也是 13 px 时，节点上分不出两者，不打标记，两项都按引擎换算显示。
 */
export function markNominalFont(host: Element, renderOptions: Readonly<Record<string, unknown>>): boolean {
  const sizes = [renderOptions.fontszInPx, renderOptions.fontszsubInPx]
  const nominal = sizes.includes(NOMINAL_FONT_PX) &&
    sizes.every((size) => size === NOMINAL_FONT_PX || Math.trunc(Number(size)) !== Math.trunc(NOMINAL_FONT_PX))
  host.toggleAttribute(NOMINAL_FONT_ATTRIBUTE, nominal)
  return nominal
}

/** 样式表不随文件走：把画好的 SVG 移出带标记的容器或序列化之前，把标称字号写到结构标签的节点上。 */
export function writeNominalFontSizes(root: ParentNode): void {
  for (const text of root.querySelectorAll<SVGTextElement>(NOMINAL_FONT_SELECTOR)) {
    text.setAttribute('font-size', NOMINAL_FONT_SIZE)
    text.style.fontSize = NOMINAL_FONT_SIZE
  }
}
