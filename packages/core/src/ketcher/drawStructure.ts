import { KetSerializer, MolSerializer, RenderStruct, Vec2 } from 'ketcher-core'
import type { DocumentStyle } from '../../../../shared/preferences'
import { editorService } from './editorService'
import { convertRenderOptions } from './renderOptions'
import { markNominalFont, writeNominalFontSizes } from './nominalFont'

/** 预览统一使用的模型→SVG 用户单位比例；让常见结构的预览键长一致。 */
const PREVIEW_MICRO_SCALE = 40
/** 预览图在卡片中的显示尺寸（CSS px）与目标键长。 */
const PREVIEW_IMAGE_WIDTH = 144
const PREVIEW_IMAGE_HEIGHT = 72
const PREVIEW_TARGET_BOND = 27
/** 结构可见边界四周的留白（SVG 用户单位），沿用原有 3 单位。 */
const PREVIEW_PADDING = 3

/** 在给定模型尺寸（以键长归一化）下，为保持目标键长且容纳结构所需的视图框宽度。 */
function previewViewWidth(widthUnits: number, heightUnits: number): number {
  const targetWidth = PREVIEW_IMAGE_WIDTH * PREVIEW_MICRO_SCALE / PREVIEW_TARGET_BOND
  return Math.max(
    targetWidth,
    widthUnits * PREVIEW_MICRO_SCALE + 2 * PREVIEW_PADDING,
    (heightUnits * PREVIEW_MICRO_SCALE + 2 * PREVIEW_PADDING) * (PREVIEW_IMAGE_WIDTH / PREVIEW_IMAGE_HEIGHT),
  )
}

/** 只有纯结构（没有文字、图片、箭头、括号分组等方向敏感对象）才做预览专用旋转。 */
function previewCanRotate(struct: ReturnType<KetSerializer['deserialize']>): boolean {
  const empty = (map: { size: number } | undefined) => !map || map.size === 0
  return empty(struct.sgroups) && empty(struct.texts) && empty(struct.images) && empty(struct.simpleObjects)
    && empty(struct.rxnArrows) && empty(struct.rxnPluses) && empty(struct.multitailArrows) && empty(struct.rgroupAttachmentPoints)
}

/** 纵长结构横放能换来更大键长时，旋转预览结构副本（只转坐标，文字仍正向）。 */
function maybeRotatePreviewStruct(struct: ReturnType<KetSerializer['deserialize']>): boolean {
  if (!previewCanRotate(struct)) return false
  const median = struct.getMedianBondLength()
  if (!(median > 0)) return false
  const bbox = struct.getCoordBoundingBox()
  const widthUnits = (bbox.max.x - bbox.min.x) / median
  const heightUnits = (bbox.max.y - bbox.min.y) / median
  const uprightWidth = previewViewWidth(widthUnits, heightUnits)
  const rotatedWidth = previewViewWidth(heightUnits, widthUnits)
  if (rotatedWidth >= uprightWidth * 0.95) return false
  const centerX = (bbox.min.x + bbox.max.x) / 2
  const centerY = (bbox.min.y + bbox.max.y) / 2
  for (const atom of struct.atoms.values()) {
    const dx = atom.pp.x - centerX
    const dy = atom.pp.y - centerY
    atom.pp = new Vec2(centerX - dy, centerY + dx)
  }
  return true
}

function fitTemplate(svg: SVGSVGElement) {
  // Raphael 会留下若干 opacity 为 0 的图层占位矩形；它们会让 getBBox 覆盖到画布原点，
  // 按这个外框裁切会把结构缩小并偏向一侧。只按实际绘制的图层计算裁切范围。
  for (const child of [...svg.children]) {
    if (!(child instanceof SVGGraphicsElement)) continue
    const style = getComputedStyle(child)
    if (Number(style.opacity) === 0 || style.display === 'none' || style.visibility === 'hidden') child.remove()
  }
  const bounds = svg.getBBox()
  // 统一预览键长：按目标键长决定视图框宽度；结构放不下时再等比缩小。
  // 视图框固定 2∶1 并居中，左右留白因此始终对称，端部标签四周仍有留白。
  const contentWidth = bounds.width + 2 * PREVIEW_PADDING
  const contentHeight = bounds.height + 2 * PREVIEW_PADDING
  const targetWidth = PREVIEW_IMAGE_WIDTH * PREVIEW_MICRO_SCALE / PREVIEW_TARGET_BOND
  const viewWidth = Math.max(targetWidth, contentWidth, contentHeight * (PREVIEW_IMAGE_WIDTH / PREVIEW_IMAGE_HEIGHT))
  const viewHeight = viewWidth * (PREVIEW_IMAGE_HEIGHT / PREVIEW_IMAGE_WIDTH)
  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  svg.setAttribute('viewBox', `${centerX - viewWidth / 2} ${centerY - viewHeight / 2} ${viewWidth} ${viewHeight}`)
  // 视图框比输出画布窄时，默认的 xMinYMin 会把结构钉在左上角；改为居中，避免结构偏向一侧。
  // 自定义模板右上角有删除按钮，窄而宽的长链若停在顶部会把右端标签压在按钮下。
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  svg.setAttribute('width', '180')
  svg.setAttribute('height', '90')
}

type Drawing =
  | { purpose: 'template'; ket: string; id: string }
  | { purpose: 'settings'; ket: string; style: DocumentStyle }
  | { purpose: 'import'; ket: string }
  | { purpose: 'nmr'; mol: string; style?: DocumentStyle }

export function previewContent(ket: string) {
  const { atoms } = new KetSerializer().deserialize(ket)
  return { hasAtoms: atoms.size > 0, charged: [...atoms.values()].some(atom => atom.charge || atom.radical) }
}

function optionsFor(input: Drawing) {
  if (input.purpose === 'nmr') {
    let style = input.style
    if (!style) {
      try {
        style = { ...editorService.getOptions() }
      } catch {
        style = {}
      }
    }
    return { ...style, cachePrefix: 'nmr-' + crypto.randomUUID() }
  }
  const base = editorService.getOptions()
  switch (input.purpose) {
    case 'settings': return { ...base, ...input.style, cachePrefix: 'settings-preview' }
    case 'import': return { ...base, cachePrefix: 'import-preview-' + Date.now() }
    case 'template': return { ...base, bondLength: PREVIEW_MICRO_SCALE, bondLengthUnit: 'px', cachePrefix: 'template-' + input.id }
  }
}

// 仅在副本上渲染。独立核磁窗口使用发起时的样式，不能从后来活动的图稿补取字段。
export function drawStructure(host: HTMLDivElement, input: Drawing): SVGSVGElement {
  const struct = input.purpose === 'nmr'
    ? new MolSerializer().deserialize(input.mol)
    : new KetSerializer().deserialize(input.ket)
  if (input.purpose === 'template') maybeRotatePreviewStruct(struct)
  const converted = convertRenderOptions({ ...optionsFor(input), autoScale: true, needCache: false })
  const options: Record<string, unknown> = { ...converted, lineWidth: converted.bondThicknessInPx }
  if (input.purpose !== 'nmr') {
    options.lineattr = { ...converted.lineattr, 'stroke-width': converted.bondThicknessInPx }
  }
  if (input.purpose === 'settings' || input.purpose === 'import') {
    options.bondSpace = options.bondSpacingInPx ?? options.bondSpace
    options.stereoBond = options.stereoBondWidthInPx ?? options.stereoBond
    options.hashSpacing = options.hashSpacingInPx ?? options.hashSpacing
  }
  if (input.purpose === 'settings') host.replaceChildren()
  const nominal = input.purpose !== 'import' && markNominalFont(host, options)
  RenderStruct.render(host, struct, options as unknown as Parameters<typeof RenderStruct.render>[2])
  const svg = host.querySelector('svg')
  if (!svg) throw new Error(input.purpose === 'nmr' ? '无法渲染预测结构' : '无法生成模板预览')
  if (nominal && (input.purpose === 'nmr' || input.purpose === 'template')) writeNominalFontSizes(svg)
  if (input.purpose === 'template') fitTemplate(svg)
  return svg
}
