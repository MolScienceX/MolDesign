import { isValidPluginId } from '../../../../../../shared/pluginIdentity'
import { isRecord, MAX_MEMBER_BYTES, type MoldManifest } from './manifest'

/** The host owns the envelope. Data schema versions and additional descriptor fields belong to the plugin. */
export interface PluginDataDescriptor extends Record<string, unknown> {
  id: string
  schemaVersion: number
  members: string[]
}

export interface MoldPluginData {
  descriptor: PluginDataDescriptor
  files: Record<string, Uint8Array>
  memberMetadata?: Record<string, Record<string, unknown>>
}

function validDescriptor(value: unknown): value is PluginDataDescriptor {
  if (!isRecord(value) || !isValidPluginId(value.id) || !Number.isSafeInteger(value.schemaVersion) ||
      Number(value.schemaVersion) < 1 || !Array.isArray(value.members) || !value.members.length) return false
  const prefix = `plugins/${value.id}/`
  return new Set(value.members).size === value.members.length && value.members.every((name: unknown) =>
    typeof name === 'string' && name.startsWith(prefix) && !name.includes('..') &&
    name.slice(prefix.length).split('/').every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part)))
}

export function validatePluginData(groups: readonly MoldPluginData[]): void {
  const ids = new Set<string>()
  for (const { descriptor, files, memberMetadata } of groups) {
    if (!validDescriptor(descriptor) || ids.has(descriptor.id) ||
        (memberMetadata && Object.entries(memberMetadata).some(([name, extra]) =>
          !Object.hasOwn(files, name) || !isRecord(extra) || ['name', 'bytes', 'sha256'].some((key) => Object.hasOwn(extra, key)))) ||
        Object.keys(files).length !== descriptor.members.length ||
        !descriptor.members.every((name) => files[name] instanceof Uint8Array && files[name].length <= MAX_MEMBER_BYTES)) {
      throw new Error('插件文档数据的归属、成员或大小无效')
    }
    ids.add(descriptor.id)
  }
}

export function readPluginData(manifest: MoldManifest, files: Record<string, Uint8Array>, archiveNames: Set<string>, invalid: Set<string>, warnings: string[]) {
  const groups: MoldPluginData[] = []
  let damaged = false
  const warn = (message: string) => {
    damaged = true
    warnings.push(message)
  }
  const raw = manifest.extensions.plugins
  const indexed = new Map(manifest.members.map((member) => [member.name, member]))
  const claimed = new Set<string>()
  if (Array.isArray(raw) && manifest.formatVersion === 2) {
    const counts = new Map<string, number>()
    for (const item of raw) {
      if (isRecord(item) && typeof item.id === 'string') counts.set(item.id, (counts.get(item.id) ?? 0) + 1)
    }
    for (const item of raw) {
      if (!validDescriptor(item) || counts.get(item.id) !== 1) {
        warn(`插件数据登记无效：${isRecord(item) && typeof item.id === 'string' ? item.id : '未知插件'}`)
        continue
      }
      for (const name of item.members) claimed.add(name)
      if (item.members.some((name) => !indexed.has(name) || !files[name] || invalid.has(name))) {
        warn(`插件 ${item.id} 数据不完整，恢复副本将省略该插件的数据`)
        continue
      }
      const memberMetadata: Record<string, Record<string, unknown>> = {}
      for (const name of item.members) {
        const { name: _name, bytes: _bytes, sha256: _hash, ...extra } = indexed.get(name)!
        if (Object.keys(extra).length) memberMetadata[name] = extra
      }
      groups.push({ descriptor: item, files: Object.fromEntries(item.members.map((name) => [name, files[name]])),
        ...(Object.keys(memberMetadata).length ? { memberMetadata } : {}) })
    }
  } else if (raw !== undefined || manifest.formatVersion === 2) {
    warn('插件数据清单缺失或格式不符')
  }
  const unclaimed = new Set([...indexed.keys(), ...archiveNames].filter((name) => name.startsWith('plugins/') && !claimed.has(name)))
  if (unclaimed.size) warn(`发现未登记的插件成员：${[...unclaimed].join('、')}`)
  return { pluginData: groups, damaged }
}
