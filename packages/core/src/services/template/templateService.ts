import { drawStructure } from '../../ketcher/drawStructure'
import { getPlatform } from '../../platform'
import type { TemplateRecord, UserTemplate } from '../../../../../shared/templates'
import { editorService } from '../../ketcher/editorService'
import { pushRecentTemplate, resolveTemplateName } from './templateSearch'

let templatePreviewQueue: Promise<void> = Promise.resolve()
let selectCustomOnNextOpen = false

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
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:180px;height:90px;pointer-events:none;'
      document.body.appendChild(host)
      try {
        const svg = drawStructure(host, { purpose: 'template', ket, id: template.id })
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
