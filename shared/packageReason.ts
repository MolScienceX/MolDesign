import type { Mode } from './officialState'

export type Availability = Mode | 'checking' | 'unavailable'

export function packageReason(state: Availability, english: boolean) {
  if (state === 'enabled') return undefined
  const reasons: Record<Exclude<Availability, 'enabled'>, [string, string]> = {
    checking: ['正在校验', 'Checking package'],
    waiting: ['等待旧版任务结束', 'Waiting for the previous version'],
    disabled: ['已停用', 'Disabled'],
    removed: ['未安装', 'Not installed'],
    removing: ['正在卸载，等待任务和窗口关闭', 'Removal pending'],
    damaged: ['校验失败', 'Verification failed'],
    revoked: ['授权已撤销', 'Authorization revoked'],
    unavailable: ['无法读取插件或本地存储', 'Package or local storage unavailable'],
  }
  return reasons[state][english ? 1 : 0]
}
