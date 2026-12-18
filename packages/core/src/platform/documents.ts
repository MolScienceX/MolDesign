import type { DialogFilter, PlatformServices } from './types'

/** id belongs to the shell. Only displayName supplies file type and UI text. */
export interface DocumentReference {
  readonly id: string
  readonly displayName: string
  readonly localPath?: string
}
export interface DocumentContent { content: string; encoding?: 'base64' }
export interface DocumentSource extends DocumentContent { ref: DocumentReference }
export interface DocumentTarget { ref: DocumentReference; formatIndex: number }
export type ExtensionPolicy = 'append' | 'exact' | 'as-selected'

export interface DocumentFiles {
  open(filters: DialogFilter[]): Promise<DocumentSource | null>
  read(ref: DocumentReference): Promise<DocumentContent>
  chooseTarget(name: string, filters: DialogFilter[], policy: ExtensionPolicy): Promise<DocumentTarget | null>
  canWrite(ref: DocumentReference): Promise<boolean>
  write(ref: DocumentReference, payload: DocumentContent): Promise<void>
  same(a: DocumentReference, b: DocumentReference): boolean
  onOpen(listener: (ref: DocumentReference) => void): () => void
  share?(name: string, payload: DocumentContent): Promise<boolean>
}

export function pathReference(path: string): DocumentReference {
  return { id: path, displayName: path.split(/[\\/]/).pop() || path, localPath: path }
}

export function selectedName(name: string, filters: DialogFilter[], index: number, policy: ExtensionPolicy): string {
  const extension = filters[index]?.extensions[0]
  if (!extension) throw new Error('系统保存对话框返回了不支持的文件类型')
  if (policy === 'as-selected' || name.toLowerCase().endsWith('.' + extension.toLowerCase())) return name
  if (policy === 'exact') throw new Error('确认保存时请选择当前文档格式的文件扩展名。')
  return name + '.' + extension
}

/** Compatibility adapter for the existing Windows path and IPC contracts. */
export function pathDocuments({ dialogs, files }: Required<Pick<PlatformServices, 'dialogs' | 'files'>>): DocumentFiles {
  function normalized(path: string) {
    const parts: string[] = []
    for (const part of path.replaceAll('\\', '/').toLowerCase().split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    return parts.join('/')
  }
  return {
    async open(filters) {
      const source = await dialogs.openFileDialog(filters)
      return source && { ref: pathReference(source.path), content: source.content, encoding: source.encoding }
    },
    async read(ref) {
      return /\.(mold|cdx)$/i.test(ref.displayName)
        ? { content: await files.readBinaryFile(ref.id), encoding: 'base64' }
        : { content: await files.readFile(ref.id) }
    },
    async chooseTarget(name, filters, policy) {
      const target = await dialogs.saveFileDialog(name, filters)
      return target && { ref: pathReference(selectedName(target.path, filters, target.formatIndex, policy)), formatIndex: target.formatIndex }
    },
    canWrite: (ref) => files.isWriteAuthorized?.(ref.id) ?? Promise.resolve(true),
    write: (ref, payload) => payload.encoding === 'base64' ? files.writeBinaryFile(ref.id, payload.content) : files.writeFile(ref.id, payload.content),
    same: (a, b) => normalized(a.id) === normalized(b.id),
    onOpen: (listener) => files.onOpenWith((path) => listener(pathReference(path))),
  }
}
