import { selectedName, type DocumentContent } from '../../packages/core/src/platform/documents'
import { createBrowserStore } from './browserStore'
import { message, sessionLocale } from '../../shared/i18n'
import { PRODUCT_FULL_NAME } from '../../shared/branding'
import type { DialogFilter, OpenedFile, PlatformCapabilities, PlatformServices, SaveSelection } from '../../packages/core/src/platform/types'

const capabilities: PlatformCapabilities = {
  fileSystem: false,
  nativeDialogs: false,
  officeStaticCopy: false,
  officeOle: false,
  recentFiles: true,
  windowControls: false,
  diagnosticIpc: false,
  // P0-03：Web 端不提供插件数据仓储（pluginData=false），也没有代码/网络/账号能力。
  pluginData: false,
  pluginCode: false,
  pluginNetwork: false,
  identity: false,
}

function chooseFile(filters: DialogFilter[]): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = filters.flatMap((filter) => filter.extensions.map((extension) => `.${extension}`)).join(',')
    input.style.display = 'none'
    let settled = false
    const finish = (file: File | null) => {
      if (settled) return
      settled = true
      window.removeEventListener('focus', onFocus)
      input.remove()
      resolve(file)
    }
    // 旧版 Safari / 部分 WebView 不派发 input 的 cancel 事件：回到窗口焦点时兜底判空，
    // 否则选择框被取消后 Promise 会永久悬挂。
    const onFocus = () => window.setTimeout(() => {
      if (!input.files || input.files.length === 0) finish(null)
    }, 300)
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => finish(null), { once: true })
    document.body.append(input)
    window.addEventListener('focus', onFocus, { once: true })
    input.click()
  })
}

const filterNamesEn: Record<string, string> = {
  mold: 'MolDesign document',
  mol: 'MOL',
  rxn: 'RXN reaction',
  sdf: 'SDF',
  smi: 'SMILES',
  cdxml: 'ChemDraw XML',
  cdx: 'ChemDraw binary',
}

function filterLabel(filter: DialogFilter): string {
  const extension = filter.extensions[0]
  if (sessionLocale() !== 'en') return `${filter.name}（.${extension}）`
  if (filter.name.includes('V3000')) return 'MOL V3000 (.mol)'
  if (filter.name.includes('V2000')) return 'MOL V2000 (.mol)'
  return `${filterNamesEn[extension] ?? filter.name} (.${extension})`
}

function chooseDownload(defaultName: string, filters: DialogFilter[]): Promise<SaveSelection | null> {
  return new Promise((resolve) => {
    const untitled = message('document.untitled')
    const titleText = document.title
    const isUntitledDocument = titleText === `${untitled} - ${PRODUCT_FULL_NAME}`
      || titleText === `*${untitled} - ${PRODUCT_FULL_NAME}`
      || titleText === `未命名 - ${PRODUCT_FULL_NAME}`
      || titleText === `*未命名 - ${PRODUCT_FULL_NAME}`
    const displayName = sessionLocale() === 'en' && isUntitledDocument
      ? defaultName.replace(/^未命名(?=\.)/, untitled)
      : defaultName
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-label', message('webSave.title'))
    const form = document.createElement('form')
    const title = document.createElement('h2')
    title.textContent = message('webSave.title')
    const nameLabel = document.createElement('label')
    nameLabel.textContent = message('webSave.fileName')
    const name = document.createElement('input')
    name.name = 'filename'
    name.value = displayName
    name.required = true
    nameLabel.append(name)
    const formatLabel = document.createElement('label')
    formatLabel.textContent = message('webSave.fileType')
    const format = document.createElement('select')
    filters.forEach((filter, index) => {
      const option = document.createElement('option')
      option.value = String(index)
      option.textContent = filterLabel(filter)
      format.append(option)
    })
    formatLabel.append(format)
    const actions = document.createElement('div')
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = message('webSave.cancel')
    const save = document.createElement('button')
    save.type = 'submit'
    save.textContent = message('webSave.download')
    actions.append(cancel, save)
    form.append(title, nameLabel, formatLabel, actions)
    dialog.append(form)
    const finish = (selection: SaveSelection | null) => {
      dialog.close()
      dialog.remove()
      resolve(selection)
    }
    cancel.addEventListener('click', () => finish(null))
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault()
      finish(null)
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      finish({ path: name.value.trim(), formatIndex: Number(format.value) })
    })
    document.body.append(dialog)
    dialog.showModal()
    name.focus()
    name.select()
  })
}

function download(path: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = path.split(/[\\/]/).pop() || 'document.mold'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  // 立即 revoke 会让部分浏览器取消尚未开始的下载，延迟回收。
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

async function clipboardText(): Promise<string> {
  try {
    return await navigator.clipboard.readText()
  } catch (error) {
    console.warn('浏览器未允许读取剪贴板，请在用户操作后重试。', error)
    return ''
  }
}

export function createBrowserPlatform(): PlatformServices {
  const virtualFiles = new Map<string, OpenedFile>()
  let dirty = false
  window.addEventListener('beforeunload', (event) => {
    if (!dirty) return
    event.preventDefault()
    event.returnValue = ''
  })
  const openFileDialog = async (filters: DialogFilter[]): Promise<OpenedFile | null> => {
    const file = await chooseFile(filters)
    if (!file) return null
    const selected: OpenedFile = /\.(mold|cdx)$/i.test(file.name)
      ? { path: file.name, content: base64(new Uint8Array(await file.arrayBuffer())), encoding: 'base64' }
      : { path: file.name, content: await file.text() }
    virtualFiles.set(file.name, selected)
    return selected
  }
  return {
    keyPlatform: 'web',
    capabilities,
    dialogs: { openFileDialog, saveFileDialog: chooseDownload },
    documents: {
      async open(filters) {
        const source = await openFileDialog(filters)
        if (!source) return null
        const ref = { id: crypto.randomUUID(), displayName: source.path }
        virtualFiles.set(ref.id, source)
        return { ref, content: source.content, encoding: source.encoding }
      },
      async read(ref) {
        const source = virtualFiles.get(ref.id)
        if (!source) throw new Error('请重新选择要打开的文档')
        return { content: source.content, encoding: source.encoding }
      },
      async chooseTarget(name, filters, policy) {
        const target = await chooseDownload(name, filters)
        if (!target) return null
        const displayName = selectedName(target.path, filters, target.formatIndex, policy)
        return { ref: { id: crypto.randomUUID(), displayName }, formatIndex: target.formatIndex }
      },
      canWrite: async () => true,
      same: (a, b) => a.id === b.id,
      async write(ref, payload: DocumentContent) {
        if (payload.encoding === 'base64') download(ref.displayName, Uint8Array.from(atob(payload.content), (c) => c.charCodeAt(0)), 'application/octet-stream')
        else download(ref.displayName, payload.content, 'text/plain;charset=utf-8')
        virtualFiles.set(ref.id, { path: ref.displayName, ...payload })
      },
      onOpen: () => () => undefined,
    },
    files: {
      readFile: async (path) => {
        const selected = virtualFiles.get(path)
        if (!selected) throw new Error('浏览器无法按路径读取文件，请重新选择文件。')
        // 二进制文档（.mold/.cdx）必须走 readBinaryFile；按文本解码只会得到乱码。
        if (selected.encoding === 'base64') throw new Error('该文件是二进制文档，请使用二进制读取通道。')
        return selected.content
      },
      readBinaryFile: async (path) => {
        const selected = virtualFiles.get(path)
        if (!selected) throw new Error('浏览器无法按路径读取文件，请重新选择文件。')
        return selected.encoding === 'base64' ? selected.content : base64(new TextEncoder().encode(selected.content))
      },
      writeFile: async (path, content) => {
        virtualFiles.set(path, { path, content })
        download(path, content, 'text/plain;charset=utf-8')
      },
      writeBinaryFile: async (path, content) => {
        virtualFiles.set(path, { path, content, encoding: 'base64' })
        download(path, Uint8Array.from(atob(content), (char) => char.charCodeAt(0)), 'application/octet-stream')
      },
      onOpenWith: () => () => undefined,
    },
    store: createBrowserStore(),
    clipboard: {
      readKetClipboard: clipboardText,
      readTextClipboard: clipboardText,
      writeTextClipboard: (text) => navigator.clipboard.writeText(text),
    },
    office: undefined,
    window: {
      setDirty: async (value) => { dirty = value },
      notifyReady: async () => undefined,
      writeDiagnostic: async (message) => { console.debug(message) },
      windowControl: async () => undefined,
      openExternal: async (url) => { window.open(url, '_blank', 'noopener,noreferrer') },
      onMenuAction: () => () => undefined,
    },
  }
}
