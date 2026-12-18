import { lstat, readdir, rm, unlink } from 'node:fs/promises'
import path from 'node:path'
import { isStableVersion } from '../../../../shared/updateManifestFormat.mjs'
import { defaultUpdatePreferences, type UpdatePreferences } from '../../../../shared/softwareUpdates'
import type { UpdateStorage } from './updateController'

/** 键值存储里本模块用到的那几个操作；electron-store 满足它。 */
export interface KeyValueStore {
  get(key: string): unknown
  set(key: string, value: unknown): void
  delete(key: string): void
}

/**
 * 读出更新偏好。只认自动检查和后台下载两项，其余的键一律丢掉，
 * 包括旧版的「退出时安装」：它没有对应的新设置项，存着也不起作用。
 */
export function readUpdatePreferences(value: unknown): UpdatePreferences {
  if (typeof value !== 'object' || value === null) return { ...defaultUpdatePreferences }
  const source = value as Record<string, unknown>
  return {
    autoCheck: typeof source.autoCheck === 'boolean' ? source.autoCheck : defaultUpdatePreferences.autoCheck,
    backgroundDownload: typeof source.backgroundDownload === 'boolean' ? source.backgroundDownload : defaultUpdatePreferences.backgroundDownload,
  }
}

export function createUpdateStorage(store: KeyValueStore): UpdateStorage {
  const pending = store.get('pendingVersion')
  return {
    lastAutomaticCheck: () => {
      const value = Number(store.get('lastAutomaticCheck'))
      return Number.isFinite(value) && value > 0 ? value : 0
    },
    recordAutomaticCheck: (time) => store.set('lastAutomaticCheck', time),
    // 只认规规矩矩的版本号
    pendingVersion: typeof pending === 'string' && isStableVersion(pending) ? pending : undefined,
    savePendingVersion: (version) => {
      if (version === undefined) store.delete('pendingVersion')
      else store.set('pendingVersion', version)
    },
    preferences: readUpdatePreferences(store.get('preferences')),
    savePreferences: (preferences) => store.set('preferences', readUpdatePreferences(preferences)),
  }
}

const SESSION_DIRECTORY = /^session-[0-9a-f]{24}$/

/**
 * 应用启动时清掉以前留下的会话目录。后端自己不删不属于本次下载的东西，
 * 而拿到单实例锁的这一份是唯一在用缓存目录的进程，所以此时的会话目录都是旧的。
 * 只删缓存根下名字符合会话目录格式的目录；不跟随链接，别的文件一律不动。
 */
export async function clearStaleUpdateSessions(cacheRoot: string): Promise<{ removed: number }> {
  let names: string[]
  try {
    names = await readdir(cacheRoot)
  } catch {
    // 缓存目录还没建过
    return { removed: 0 }
  }
  let removed = 0
  for (const name of names) {
    if (!SESSION_DIRECTORY.test(name)) continue
    const entry = path.join(cacheRoot, name)
    try {
      const stats = await lstat(entry)
      if (stats.isSymbolicLink()) await unlink(entry)
      else if (stats.isDirectory()) await rm(entry, { recursive: true, force: true })
      else continue
      removed += 1
    } catch {
      // 删不掉的留着，不影响启动
    }
  }
  return { removed }
}
