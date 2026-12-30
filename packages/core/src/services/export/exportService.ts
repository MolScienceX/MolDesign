import { editorService } from '../../ketcher/editorService'
import { getDocumentFiles } from '../../platform'
import type { DocumentReference } from '../../platform/documents'
import { documentStore } from '../document/documentStore'
import { enqueueDocumentCopy, writeDocumentFile } from '../document/documentPersistence'
import { captureDocumentOrigin, isActiveDocumentOrigin, isDocumentEditorCurrent, type DocumentOperationOrigin } from '../document/documentFileTargets'

async function exportPath(name: string, extension: 'svg' | 'png'): Promise<DocumentReference | null> {
  const selection = await getDocumentFiles().chooseTarget(`${name}.${extension}`, [
    { name: extension === 'svg' ? 'SVG 矢量图' : 'PNG 图片', extensions: [extension] },
  ], 'as-selected')
  return selection?.ref ?? null
}

async function selectionCanvasSvg(origin: DocumentOperationOrigin): Promise<string> {
  if (documentStore.boundEditorTabId !== origin.tabId) {
    throw new Error('导出已中止：编辑器绑定不属于发起图稿。')
  }
  const snapshot = await editorService.getCanvasSnapshot()
  // captureCanvasSvg 会读取当前适配器的样式；快照返回后若来源已切走、编辑或解绑，不能拼接两份图稿。
  if (!isActiveDocumentOrigin(origin) || documentStore.boundEditorTabId !== origin.tabId
    || documentStore.revision !== origin.revision || !isDocumentEditorCurrent(origin)) {
    throw new Error('导出已中止：发起图稿在取快照期间发生切换或修改，请重试。')
  }
  return editorService.captureCanvasSvg(snapshot.ket, snapshot.presentation)
}

export async function exportCanvasSvg(): Promise<boolean> {
  const origin = captureDocumentOrigin()
  const name = documentStore.documentName.replace(/\.[^.]+$/, '') || '未命名'
  // 在等待保存框之前启动发起稿的快照；其后切标签或关闭，不得再读取另一图稿。
  const content = selectionCanvasSvg(origin)
  void content.catch(() => undefined)
  const targetPath = await exportPath(name, 'svg')
  if (!targetPath) return false
  const svg = await content
  return enqueueDocumentCopy(async () => {
    await writeDocumentFile(targetPath, { content: svg }, { origin, rejectInitiatorBinding: true, requireActiveOrigin: false })
    return true
  })
}

export async function canvasSvgToPng(svg: string, scale = 2): Promise<Blob> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('无法将画布快照转换为 PNG'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法创建 PNG 画布')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('PNG 编码失败')), 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function exportCanvasPng(scale = 2): Promise<boolean> {
  const origin = captureDocumentOrigin()
  const name = documentStore.documentName.replace(/\.[^.]+$/, '') || '未命名'
  const svg = selectionCanvasSvg(origin)
  void svg.catch(() => undefined)
  const targetPath = await exportPath(name, 'png')
  if (!targetPath) return false
  const png = await pngBase64(await svg, scale)
  return enqueueDocumentCopy(async () => {
    await writeDocumentFile(targetPath, { content: png, encoding: 'base64' }, { origin, rejectInitiatorBinding: true, requireActiveOrigin: false })
    return true
  })
}

async function pngBase64(svg: string, scale: number): Promise<string> {
  const png = await canvasSvgToPng(svg, scale)
  const bytes = new Uint8Array(await png.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}
