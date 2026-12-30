import { createContext, useContext, useState, type ReactNode, type RefObject } from 'react'
import { Editor } from 'ketcher-react'
import type { Ketcher } from 'ketcher-core'
import { desktopButtons } from './editorCompatibility'
import { StructServicePool } from './structServicePool'

const Workspace = createContext<StructServicePool | null>(null)

export function EditorWorkspace({ children }: { children: ReactNode }) {
  const [pool] = useState(() => new StructServicePool())
  return <Workspace.Provider value={pool}>{children}</Workspace.Provider>
}

export function MountedEditor({ container, onReady, onError }: {
  container: RefObject<HTMLDivElement>
  onReady: (editor: Ketcher, container: HTMLElement) => void
  onError: (message: string) => void
}) {
  const pool = useContext(Workspace)
  if (!pool) throw new Error('编辑器必须挂载在工作区内')
  return <Editor
    staticResourcesUrl="./"
    structServiceProvider={pool.provider}
    disableMacromoleculesEditor
    buttons={desktopButtons}
    onInit={editor => {
      if (container.current) onReady(editor, container.current)
    }}
    errorHandler={onError}
  />
}
