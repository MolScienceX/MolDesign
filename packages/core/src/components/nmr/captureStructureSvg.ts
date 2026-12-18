/**
 * B7-09B：把屏幕上已渲染的结构 SVG 克隆成可独立打开的导出件。
 * 工作区内窗口与独立只读结果窗共用这一份清理逻辑：复制计算样式、
 * 去掉 hover/active 固化值，再由调用方组合谱图。
 */
export function captureNmrStructureSvg(host: HTMLElement | null): string | null {
  const svg = host?.querySelector('svg')
  if (!svg) return null
  const clone = svg.cloneNode(true) as SVGSVGElement
  const originals = [...svg.querySelectorAll('*')]
  const clones = [...clone.querySelectorAll('*')]
  clones.forEach((element, elementIndex) => {
    const source = originals[elementIndex]
    if (!source) return
    const style = window.getComputedStyle(source)
    for (const property of ['fill', 'stroke', 'stroke-width', 'font-size', 'font-family', 'font-weight', 'text-anchor'] as const) {
      const value = style.getPropertyValue(property)
      if (value) element.setAttribute(property, value)
    }
    element.removeAttribute('data-highlighted-signal')
  })
  // 不能只删 class：hover 时 stroke-width/font-weight 已被复制成显式属性，必须显式复位。
  clone.querySelectorAll('.nmr-atom-hit').forEach((element) => element.setAttribute('stroke-width', '0'))
  clone.querySelectorAll('.nmr-shift-label').forEach((element) => element.setAttribute('font-weight', '600'))
  clones.forEach((element) => element.removeAttribute('class'))
  const viewBox = svg.viewBox.baseVal
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    clone.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`)
  }
  clone.removeAttribute('width')
  clone.removeAttribute('height')
  clone.removeAttribute('style')
  return clone.outerHTML
}
