import { documentService } from '../document/documentService'
import { editorService } from '../../ketcher/editorService'
import { getDocumentFiles } from '../../platform'
import type { DocumentReference } from '../../platform/documents'

async function exportPath(extension: 'svg' | 'png'): Promise<DocumentReference | null> {
  const name = documentService.getState().documentName.replace(/\.[^.]+$/, '') || '未命名'
  const selection = await getDocumentFiles().chooseTarget(`${name}.${extension}`, [
    { name: extension === 'svg' ? 'SVG 矢量图' : 'PNG 图片', extensions: [extension] },
  ], 'as-selected')
  return selection?.ref ?? null
}

async function selectionCanvasSvg(): Promise<string> {
  const snapshot = await editorService.getCanvasSnapshot()
  return editorService.captureCanvasSvg(snapshot.ket, snapshot.presentation)
}

export async function exportCanvasSvg(): Promise<boolean> {
  const targetPath = await exportPath('svg')
  if (!targetPath) return false
  await getDocumentFiles().write(targetPath, { content: await selectionCanvasSvg() })
  return true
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
  const targetPath = await exportPath('png')
  if (!targetPath) return false
  const png = await canvasSvgToPng(await selectionCanvasSvg(), scale)
  const bytes = new Uint8Array(await png.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  await getDocumentFiles().write(targetPath, { content: btoa(binary), encoding: 'base64' })
  return true
}
