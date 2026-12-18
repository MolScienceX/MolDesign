import { strFromU8 } from 'fflate'

export const MOLD_MIMETYPE = 'application/vnd.moldesign.mold'
export const MOLD_FORMAT = 'moldesign-mold'
export const MOLD_FORMAT_VERSION = 2

export const MAX_MEMBER_BYTES = 64 * 1024 * 1024
export const MAX_TOTAL_BYTES = 128 * 1024 * 1024
export const MAX_MEMBERS = 1000
export const MAX_MANIFEST_BYTES = 1024 * 1024

export interface MoldMeta {
  documentId: string
  created: string
  appVersion: string
  ketcherVersion: string
  omitted: string[]
  /** 固定写入的修改时间；仅用于测试与工具链做字节级可复现验证，正常保存不传。 */
  modified?: string
}

export interface MoldMember {
  name: string
  sha256: string
  bytes: number
}

export interface MoldManifest {
  format: typeof MOLD_FORMAT
  formatVersion: number
  document: {
    id: string
    created: string
    modified: string
  }
  generator: {
    app: string
    version: string
    ketcher: string
  }
  authoritative: 'content.ket'
  payload?: {
    file: 'structure.mol' | 'reaction.rxn'
    format: 'mol-v3000' | 'rxn-v3000'
    lossy: true
    omitted: string[]
  }
  members: MoldMember[]
  extensions: Record<string, unknown>
}

const omittedObjectTypes = new Set([
  'texts',
  'simpleObjects',
  'images',
  'multitailArrows',
  'arrows',
])

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

function isUuidV4(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function invalidManifest(): never {
  throw new Error('文件已损坏，无法读取')
}

export function parseManifest(bytes: Uint8Array): MoldManifest {
  if (bytes.length > MAX_MANIFEST_BYTES) {
    throw new Error('manifest.json 超过 1 MiB 大小限制')
  }
  let value: unknown
  try {
    value = JSON.parse(strFromU8(bytes))
  } catch {
    return invalidManifest()
  }
  if (!isRecord(value)) return invalidManifest()
  if (value.format !== MOLD_FORMAT) throw new Error('这不是 MolDesign 文档')
  if (typeof value.formatVersion !== 'number' || !Number.isInteger(value.formatVersion)) {
    return invalidManifest()
  }
  if (value.formatVersion > MOLD_FORMAT_VERSION) {
    throw new Error('文件由更新版本的 MolDesign 创建，请升级后打开')
  }
  if (value.formatVersion < 1 || value.authoritative !== 'content.ket') return invalidManifest()
  if (!isRecord(value.document) || !isUuidV4(value.document.id) ||
      !isIsoDate(value.document.created) || !isIsoDate(value.document.modified)) {
    return invalidManifest()
  }
  if (!isRecord(value.generator) || typeof value.generator.app !== 'string' ||
      typeof value.generator.version !== 'string' || typeof value.generator.ketcher !== 'string') {
    return invalidManifest()
  }
  if (!Array.isArray(value.members) || value.members.length > MAX_MEMBERS ||
      !isRecord(value.extensions)) {
    return invalidManifest()
  }

  const names = new Set<string>()
  for (const member of value.members) {
    if (!isRecord(member) || typeof member.name !== 'string' ||
        !/^[0-9a-f]{64}$/.test(String(member.sha256)) ||
        typeof member.bytes !== 'number' || !Number.isInteger(member.bytes) ||
        member.bytes < 0 || member.bytes > MAX_MEMBER_BYTES || names.has(member.name)) {
      return invalidManifest()
    }
    names.add(member.name)
  }

  if (value.payload !== undefined) {
    const payload = value.payload
    if (!isRecord(payload) ||
        !['structure.mol', 'reaction.rxn'].includes(String(payload.file)) ||
        !['mol-v3000', 'rxn-v3000'].includes(String(payload.format)) ||
        payload.lossy !== true || !Array.isArray(payload.omitted) ||
        !payload.omitted.every((item) => typeof item === 'string' && omittedObjectTypes.has(item))) {
      return invalidManifest()
    }
    const expectedFormat = payload.file === 'structure.mol' ? 'mol-v3000' : 'rxn-v3000'
    if (payload.format !== expectedFormat) return invalidManifest()
  }

  return value as unknown as MoldManifest
}
