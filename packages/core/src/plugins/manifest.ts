import type { PluginManifest } from '../../../plugin-sdk/src/manifest'
import { isApiVersionCompatible, parseSemver } from './apiVersion'
import { isValidPluginId } from '../../../../shared/pluginIdentity'
export { isValidPluginId } from '../../../../shared/pluginIdentity'
import { emptyPermissions, normalizePermissions, type NormalizedPermissions } from './permissions'

/**
 * P0-02：宿主侧 manifest 校验器。
 *
 * 边界（任务书要求）：
 * - 输入按公开 SDK 类型校验，不复制一份公开类型定义；
 * - 本模块**不读取、不 import** `manifest.entry` 指向的代码，也不创建 Worker/iframe；
 * - 所有失败返回稳定错误码，未知字段/未知贡献点/未知权限一律拒绝；
 * - 路径只接受仓库内相对 POSIX 路径，拒绝绝对路径、`..`、反斜杠与 NUL。
 */
export type ManifestErrorCode =
  | 'manifest-not-object'
  | 'unknown-field'
  | 'missing-field'
  | 'invalid-id'
  | 'invalid-name'
  | 'invalid-version'
  | 'invalid-api-version'
  | 'api-version-incompatible'
  | 'invalid-publisher'
  | 'invalid-description'
  | 'invalid-entry'
  | 'invalid-path'
  | 'unknown-contribution-type'
  | 'invalid-contribution'
  | 'duplicate-contribution'
  | 'permissions-not-object'
  | 'unknown-permission'
  | 'invalid-permission'
  | 'invalid-network-domain'

export interface ManifestError {
  code: ManifestErrorCode
  path: string
  message: string
}

export type ManifestValidation =
  | { ok: true; manifest: PluginManifest; permissions: NormalizedPermissions }
  | { ok: false; errors: ManifestError[] }

const TOP_LEVEL_FIELDS = new Set([
  'id',
  'name',
  'version',
  'apiVersion',
  'publisher',
  'description',
  'entry',
  'contributions',
  'permissions',
])

const CONTRIBUTION_FIELDS = {
  template: new Set(['type', 'id', 'name', 'category', 'file', 'keywords']),
  command: new Set(['type', 'id', 'title']),
  view3d: new Set(['type', 'id', 'title']),
  'geometry-exporter': new Set(['type', 'id', 'title', 'extensions']),
} as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 只接受相对 POSIX 安全路径；不解析、不访问文件系统。 */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return false
  if (value.includes('\0') || value.includes('\\')) return false
  if (value.startsWith('/')) return false
  if (/^[a-zA-Z]:/.test(value)) return false
  const segments = value.split('/')
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

function pushUnique(errors: ManifestError[], error: ManifestError): void {
  if (!errors.some((item) => item.code === error.code && item.path === error.path)) errors.push(error)
}

function validateContribution(
  input: unknown,
  index: number,
  seenIds: Set<string>,
  errors: ManifestError[],
): void {
  const path = `contributions[${index}]`
  if (!isPlainObject(input)) {
    pushUnique(errors, { code: 'invalid-contribution', path, message: '贡献点必须是对象' })
    return
  }
  const type = input.type
  if (type !== 'template' && type !== 'command' && type !== 'view3d' && type !== 'geometry-exporter') {
    pushUnique(errors, {
      code: 'unknown-contribution-type',
      path: `${path}.type`,
      message: `未知贡献点类型：${String(type)}`,
    })
    return
  }
  const allowed = CONTRIBUTION_FIELDS[type]
  if (type === 'geometry-exporter') {
    const suffixes = input.extensions
    if (!Array.isArray(suffixes) || !suffixes.length || suffixes.length > 8 ||
        !suffixes.every((suffix) => typeof suffix === 'string' && /^[a-z0-9]{1,12}$/.test(suffix)) ||
        new Set(suffixes).size !== suffixes.length) {
      pushUnique(errors, { code: 'invalid-contribution', path: path + '.extensions', message: '导出器须声明唯一的文件扩展名' })
    }
  }
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      pushUnique(errors, { code: 'unknown-field', path: `${path}.${key}`, message: `贡献点未知字段：${key}` })
    }
  }
  const id = input.id
  if (!isValidPluginId(id)) {
    pushUnique(errors, { code: 'invalid-contribution', path: `${path}.id`, message: '贡献点 id 非法' })
  } else {
    const key = `${type}:${id}`
    if (seenIds.has(key)) {
      pushUnique(errors, { code: 'duplicate-contribution', path: `${path}.id`, message: `重复贡献点：${key}` })
    }
    seenIds.add(key)
  }
  if (type === 'template') {
    if (typeof input.name !== 'string' || input.name.trim().length === 0) {
      pushUnique(errors, { code: 'invalid-contribution', path: `${path}.name`, message: '模板贡献点缺少 name' })
    }
    if (typeof input.category !== 'string' || input.category.trim().length === 0) {
      pushUnique(errors, { code: 'invalid-contribution', path: `${path}.category`, message: '模板贡献点缺少 category' })
    }
    if (!isSafeRelativePath(input.file)) {
      pushUnique(errors, { code: 'invalid-path', path: `${path}.file`, message: '模板文件必须是安全的相对路径' })
    }
    if (input.keywords !== undefined) {
      const keywords = input.keywords
      if (!Array.isArray(keywords) || keywords.some((keyword) => typeof keyword !== 'string' || keyword.trim().length === 0)) {
        pushUnique(errors, { code: 'invalid-contribution', path: `${path}.keywords`, message: 'keywords 必须是非空字符串数组' })
      } else if (keywords.length > 50) {
        pushUnique(errors, { code: 'invalid-contribution', path: `${path}.keywords`, message: 'keywords 最多 50 项' })
      }
    }
  } else if (typeof input.title !== 'string' || input.title.trim().length === 0) {
    pushUnique(errors, { code: 'invalid-contribution', path: `${path}.title`, message: '贡献点缺少 title' })
  }
}

export function validatePluginManifest(input: unknown): ManifestValidation {
  const errors: ManifestError[] = []
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ code: 'manifest-not-object', path: '', message: 'manifest 必须是对象' }] }
  }

  for (const key of Object.keys(input)) {
    if (!TOP_LEVEL_FIELDS.has(key)) {
      errors.push({ code: 'unknown-field', path: key, message: `未知顶级字段：${key}` })
    }
  }

  const id = input.id
  if (!isValidPluginId(id)) {
    errors.push({ code: 'invalid-id', path: 'id', message: 'id 必须是 3–64 位小写反向域名风格标识' })
  }
  const name = input.name
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 128) {
    errors.push({ code: 'invalid-name', path: 'name', message: 'name 必须是 1–128 字符' })
  }
  const version = input.version
  if (typeof version !== 'string' || parseSemver(version) === null) {
    errors.push({ code: 'invalid-version', path: 'version', message: 'version 必须是 semver（如 1.2.3）' })
  }
  const apiVersion = input.apiVersion
  if (typeof apiVersion !== 'string' || parseSemver(apiVersion) === null) {
    errors.push({ code: 'invalid-api-version', path: 'apiVersion', message: 'apiVersion 必须是 semver' })
  } else if (typeof version === 'string' && parseSemver(version) !== null && !isApiVersionCompatible(apiVersion)) {
    errors.push({
      code: 'api-version-incompatible',
      path: 'apiVersion',
      message: `apiVersion ${apiVersion} 与宿主主版本不兼容`,
    })
  }
  const publisher = input.publisher
  if (typeof publisher !== 'string' || publisher.trim().length === 0 || publisher.length > 128) {
    errors.push({ code: 'invalid-publisher', path: 'publisher', message: 'publisher 必须是 1–128 字符' })
  }
  if (input.description !== undefined) {
    const description = input.description
    if (typeof description !== 'string' || description.length > 2000) {
      errors.push({ code: 'invalid-description', path: 'description', message: 'description 最多 2000 字符' })
    }
  }
  if (input.entry !== undefined && !isSafeRelativePath(input.entry)) {
    errors.push({ code: 'invalid-entry', path: 'entry', message: 'entry 必须是安全的相对路径' })
  }

  const contributions = input.contributions
  if (contributions !== undefined) {
    if (!Array.isArray(contributions)) {
      errors.push({ code: 'invalid-contribution', path: 'contributions', message: 'contributions 必须是数组' })
    } else if (contributions.length > 100) {
      errors.push({ code: 'invalid-contribution', path: 'contributions', message: 'contributions 最多 100 项' })
    } else {
      const seenIds = new Set<string>()
      contributions.forEach((contribution, index) => validateContribution(contribution, index, seenIds, errors))
      const geometry = contributions.some((item) => isPlainObject(item) && (item.type === 'view3d' || item.type === 'geometry-exporter'))
      if (geometry && !(typeof apiVersion === 'string' && (parseSemver(apiVersion)?.minor ?? 0) >= 1)) {
        errors.push({ code: 'api-version-incompatible', path: 'apiVersion', message: '三维贡献点需要 API 1.1 或更高版本' })
      }
      if (geometry && !(isPlainObject(input.permissions) && input.permissions.documentRead === true)) {
        errors.push({ code: 'invalid-permission', path: 'permissions.documentRead', message: '三维贡献点需要声明文档读取权限' })
      }
    }
  }

  const permissionsResult = normalizePermissions(input.permissions)
  if (!permissionsResult.ok) {
    for (const issue of permissionsResult.issues) {
      errors.push({ code: issue.code, path: issue.path, message: issue.message })
    }
  }

  if (errors.length > 0) return { ok: false, errors }

  const manifest: PluginManifest = {
    id: id as string,
    name: name as string,
    version: version as string,
    apiVersion: apiVersion as string,
    publisher: publisher as string,
    ...(input.description === undefined ? {} : { description: input.description as string }),
    ...(input.entry === undefined ? {} : { entry: input.entry as string }),
    ...(input.contributions === undefined ? {} : { contributions: input.contributions as PluginManifest['contributions'] }),
    ...(input.permissions === undefined ? {} : { permissions: input.permissions as PluginManifest['permissions'] }),
  }
  return { ok: true, manifest, permissions: permissionsResult.ok ? permissionsResult.permissions : emptyPermissions() }
}
