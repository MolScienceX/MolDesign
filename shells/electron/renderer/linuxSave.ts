import { sessionLocale } from '../../../shared/i18n'
import type { DialogFilter, DialogServices } from '../../../packages/core/src/platform/types'

type FormatPicker = (filters: DialogFilter[]) => Promise<number | null>

// A native Linux file picker returns a path but no active filter. Ask for the
// writer first. In particular, the two MOL writers cannot be inferred by suffix.
export async function linuxSave(
  name: string, filters: DialogFilter[], save: DialogServices['saveFileDialog'], pick: FormatPicker,
) {
  const index = filters.length > 1 ? await pick(filters) : 0
  if (index === null) return null
  const filter = filters[index]
  const extension = filter?.extensions[0]
  if (!Number.isInteger(index) || !extension) throw new Error('无效的保存格式')
  const proposed = filters.length === 1 ? name : name.replace(/\.[^./]+$/, '') + '.' + extension
  const result = await save(proposed, [filter])
  if (!result) return null
  if (result.formatIndex !== 0 || !result.path.toLowerCase().endsWith('.' + extension.toLowerCase())) {
    throw new Error('保存路径与所选格式不一致')
  }
  return { path: result.path, formatIndex: index }
}

export const chooseLinuxFormat: FormatPicker = (filters) => new Promise((resolve) => {
  const en = sessionLocale() === 'en'
  const dialog = document.createElement('dialog')
  dialog.className = 'linux-format'
  const form = document.createElement('form')
  form.method = 'dialog'
  const label = document.createElement('label')
  label.textContent = en ? 'File format' : '选择文件格式'
  dialog.setAttribute('aria-label', label.textContent)
  const formats = document.createElement('select')
  formats.autofocus = true
  filters.forEach((filter, i) => formats.add(new Option(filter.name, String(i))))
  label.append(formats)
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = en ? 'Cancel' : '取消'
  cancel.onclick = () => dialog.close()
  const next = document.createElement('button')
  next.value = 'continue'
  next.textContent = en ? 'Continue…' : '继续…'
  form.append(label, cancel, next)
  dialog.append(form)
  dialog.onclose = () => {
    dialog.remove()
    resolve(dialog.returnValue === 'continue' ? formats.selectedIndex : null)
  }
  document.body.append(dialog)
  dialog.showModal()
})
