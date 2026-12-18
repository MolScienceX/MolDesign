import { convertRenderOptions, KetSerializer, RenderStruct, Vec2 } from '../../ketcher'
import { getPlatform } from '../../platform'
import type { TemplateRecord, UserTemplate } from '../../../../../shared/templates'
import { editorService } from '../../ketcher/editorService'
import { markNominalFont, writeNominalFontSizes } from '../../ketcher/nominalFont'
import { pushRecentTemplate, resolveTemplateName } from './templateSearch'

let templatePreviewQueue: Promise<void> = Promise.resolve()
let selectCustomOnNextOpen = false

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

export const templateService = {
  async listCustom(): Promise<TemplateRecord[]> {
    return (await getPlatform().store.getUserTemplates()).map((template) => ({ ...template, builtIn: false }))
  },

  consumeCustomSelection(): boolean {
    const selected = selectCustomOnNextOpen
    selectCustomOnNextOpen = false
    return selected
  },

  async saveSelection(name?: string): Promise<UserTemplate> {
    const selection = editorService.selection()
    if (!selection.atoms?.length && !selection.bonds?.length) {
      throw new Error('请先选择要保存为模板的原子或化学键。')
    }
    const ket = await editorService.getKet()
    const content = await editorService.getMolfileFromKet(ket, 'v3000', selection)
    const saved = await getPlatform().store.saveUserTemplate({
      name: resolveTemplateName(name),
      content,
    })
    selectCustomOnNextOpen = true
    return saved
  },

  async select(template: TemplateRecord): Promise<void> {
    if (template.group === 'Functional Groups') {
      editorService.selectFunctionalGroup(template.content, `template.custom.${template.id}`)
      await this.rememberRecent(template.id)
      return
    }
    if (template.builtIn && template.command) {
      editorService.clickAdapterCommand(template.command)
      editorService.setActiveTool(`template.${template.id}`)
      await this.rememberRecent(template.id)
      return
    }
    await templatePreviewQueue
    await editorService.selectTemplate(template.content, `template.custom.${template.id}`)
    await this.rememberRecent(template.id)
  },

  async rememberRecent(id: string): Promise<void> {
    try {
      const current = await getPlatform().store.getRecentTemplates()
      await getPlatform().store.setRecentTemplates(pushRecentTemplate(current, id))
    } catch {
      // 最近使用只是便利功能，失败不应影响模板插入
    }
  },

  renderSvg(template: TemplateRecord): Promise<string> {
    const render = async () => {
      if (!editorService.get()) throw new Error('编辑器尚未就绪')
      const ket = await editorService.convertDocument(template.content)
      const struct = new KetSerializer().deserialize(ket)
      // 只旋转预览结构副本；template.content 与放入画布的结构保持原方向。
      maybeRotatePreviewStruct(struct)
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:180px;height:90px;pointer-events:none;'
      document.body.appendChild(host)
      try {
        const converted = convertRenderOptions({
          ...editorService.getOptions(),
          autoScale: true,
          bondLength: PREVIEW_MICRO_SCALE,
          bondLengthUnit: 'px',
          cachePrefix: `template-${template.id}`,
          needCache: false,
        } as unknown as Parameters<typeof convertRenderOptions>[0])
        const nominalFont = markNominalFont(host, converted)
        RenderStruct.render(host, struct, {
          ...converted,
          lineWidth: converted.bondThicknessInPx,
          lineattr: { ...converted.lineattr, 'stroke-width': converted.bondThicknessInPx },
        })
        const svg = host.querySelector<SVGSVGElement>('svg')
        if (!svg) throw new Error('无法生成模板预览')
        if (nominalFont) writeNominalFontSizes(svg)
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
        return new XMLSerializer().serializeToString(svg)
      } finally {
        host.remove()
      }
    }
    const result = templatePreviewQueue.then(render)
    templatePreviewQueue = result.then(() => undefined, () => undefined)
    return result
  },

  deleteCustom(id: string): Promise<void> {
    return getPlatform().store.deleteUserTemplate(id)
  },
}
