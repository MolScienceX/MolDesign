/**
 * 只读结果窗在主进程的登记表。
 *
 * 注册接口与更新服务共享以下签名。
 *
 *   updateInstallSite().registerReadonlyResultWindow(windowId) => 注销函数
 *
 * 创建更新站点后调用 `attachReadonlyResultWindowUpdateSite(site)`。
 * 未启用更新模块时登记表保持空 registrar，结果窗照常可用。
 * 注销函数在 `closed` 时调用一次；登记本身失败（更新能力不可用或抛错）不影响结果窗。
 */

export type ReadonlyResultWindowRegistrar = (windowId: number) => () => void

export interface ReadonlyResultWindowUpdateSite {
  registerReadonlyResultWindow(windowId: number): () => void
}

export interface ReadonlyResultWindowRegistry {
  setRegistrar(registrar: ReadonlyResultWindowRegistrar | null): void
  register(windowId: number): void
  release(windowId: number): void
  has(windowId: number): boolean
  ids(): number[]
}

export function createReadonlyResultWindowRegistry(
  registrar: ReadonlyResultWindowRegistrar | null = null,
): ReadonlyResultWindowRegistry {
  let current = registrar
  const unregisters = new Map<number, (() => void) | null>()
  return {
    setRegistrar(next) {
      current = next
    },
    register(windowId) {
      if (unregisters.has(windowId)) return
      let release: (() => void) | null = null
      try {
        const candidate = current?.(windowId)
        if (typeof candidate === 'function') release = candidate
      } catch {
        // 登记方不可用时只记录窗口本身，结果窗继续工作。
        release = null
      }
      unregisters.set(windowId, release)
    },
    release(windowId) {
      const release = unregisters.get(windowId)
      if (release === undefined) return
      unregisters.delete(windowId)
      try {
        release?.()
      } catch {
        // 注销失败不得影响窗口关闭。
      }
    },
    has: (windowId) => unregisters.has(windowId),
    ids: () => [...unregisters.keys()],
  }
}

/** 进程级单例：窗口创建/关闭与更新站点都通过它对接。 */
export const readonlyResultWindows = createReadonlyResultWindowRegistry()

export function attachReadonlyResultWindowUpdateSite(site: ReadonlyResultWindowUpdateSite): void {
  readonlyResultWindows.setRegistrar((windowId) => site.registerReadonlyResultWindow(windowId))
}
