import { editorService } from '../../ketcher/editorService'

export async function generateMoleculeSvg(ket: string): Promise<string> {
  const ketcher = editorService.get()
  if (!ketcher) {
    throw new Error('编辑器尚未初始化完成，请稍后重试。')
  }
  const image = await ketcher.generateImage(ket, {
    outputFormat: 'svg',
  })
  return image.text()
}
