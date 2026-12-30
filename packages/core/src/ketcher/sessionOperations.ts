import type { Ketcher } from 'ketcher-core'
import { editorService } from './editorService'

type Instance = { ketcher: Ketcher; container: HTMLElement }

export function bindInstance(instance: Instance) {
  editorService.init(instance.ketcher, instance.container)
}

export function matchesInstance(instance: Instance | undefined, editor: Ketcher, container?: HTMLElement) {
  return instance?.ketcher === editor && (container === undefined || instance.container === container)
}

/** 仅恢复发起标签仍存在的原子坐标，不影响切换后正在编辑的标签。 */
export function restoreProjection(instance: Instance, points: Array<{ id: number; x: number; y: number }>,
  report: (error: unknown) => void) {
  const editor = instance.ketcher.editor
  const struct = editor.struct()
  for (const { id, x, y } of points) {
    const atom = struct.atoms.get(id)
    if (atom) {
      atom.pp.x = x
      atom.pp.y = y
    }
  }
  try {
    editor.render.update(true)
  } catch (error) {
    report(error)
  }
}
