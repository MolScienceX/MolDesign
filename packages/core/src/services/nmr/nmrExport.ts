import { getDocumentFiles } from '../../platform'
import type { DialogFilter } from '../../platform/types'
import { enqueueDocumentCopy, writeDocumentFile } from '../document/documentPersistence'

// The package supplies only the image. The host owns the target and checks
// document bindings again after encoding, immediately before the write.
export async function saveResultImage(file: string, filters: DialogFilter[], encoding: 'utf8' | 'base64',
  provide: () => Promise<string>): Promise<boolean> {
  const target = await getDocumentFiles().chooseTarget(file, filters, 'as-selected')
  if (!target) return false
  const data = await provide()
  return enqueueDocumentCopy(async () => {
    await writeDocumentFile(target.ref, encoding === 'utf8' ? { content: data } : { content: data, encoding }, { origin: null })
    return true
  })
}
