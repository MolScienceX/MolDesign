import { editorService } from '../../ketcher/editorService'
import { structureCheckZh } from './structureCheckZh'

let revision = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function scheduleStructureCheck(onResult: (results: Record<string, string>) => void, onError: (message: string) => void): void {
  revision += 1
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    const requested = revision
    void editorService.checkStructure()
      .then((results) => {
        if (requested === revision) onResult(Object.fromEntries(Object.entries(results).map(([type, message]) => [type, structureCheckZh(message)])))
      })
      .catch((error: unknown) => {
        if (requested === revision) onError(error instanceof Error ? error.message : String(error))
      })
  }, 650)
}

export function cancelStructureCheck(): void {
  revision += 1
  if (timer) clearTimeout(timer)
  timer = undefined
}

/**
 * 立即执行一次结构检查并返回中文结果。
 * 用于菜单/快捷键的"检查结构"入口：不经过 650ms 去抖，也不覆盖编辑后的实时检查状态。
 */
export async function runStructureCheck(): Promise<Record<string, string>> {
  cancelStructureCheck()
  const results = await editorService.checkStructure()
  return Object.fromEntries(
    Object.entries(results).map(([type, message]) => [type, structureCheckZh(message)]),
  )
}
