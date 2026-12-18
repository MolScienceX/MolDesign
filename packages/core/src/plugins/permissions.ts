import type { PluginPermissions } from '../../../plugin-sdk/src/manifest'

/**
 * P0-02：权限默认值与规范化。
 *
 * 规则：
 * - 未声明 = false / 空数组，绝不因为缺字段而放宽；
 * - 只接受已知权限名，未知权限直接拒绝；
 * - `network` 只接受**规范化域名**数组：小写、无协议/路径/端口/通配符，精确匹配；
 * - 去重后保持稳定顺序。
 */
export const KNOWN_PERMISSION_NAMES = [
  'documentRead',
  'documentWrite',
  'clipboard',
  'storage',
  'network',
  'ai',
] as const

export type KnownPermissionName = (typeof KNOWN_PERMISSION_NAMES)[number]

export interface NormalizedPermissions {
  documentRead: boolean
  documentWrite: boolean
  clipboard: boolean
  storage: boolean
  network: string[]
  ai: boolean
}

export type PermissionIssueCode = 'permissions-not-object' | 'unknown-permission' | 'invalid-permission' | 'invalid-network-domain'

export interface PermissionIssue {
  code: PermissionIssueCode
  path: string
  message: string
}

export type PermissionValidation =
  | { ok: true; permissions: NormalizedPermissions }
  | { ok: false; issues: PermissionIssue[] }

export function emptyPermissions(): NormalizedPermissions {
  return {
    documentRead: false,
    documentWrite: false,
    clipboard: false,
    storage: false,
    network: [],
    ai: false,
  }
}

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** 单个域名是否合法：至少两段、全小写、无通配符/协议/端口/路径、非纯 IP。 */
export function isNormalizedDomain(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 253) return false
  if (value !== value.toLowerCase()) return false
  const labels = value.split('.')
  if (labels.length < 2) return false
  if (labels.every((label) => /^\d+$/.test(label))) return false
  return labels.every((label) => DOMAIN_LABEL.test(label))
}

export function normalizePermissions(input: unknown): PermissionValidation {
  if (input === undefined) return { ok: true, permissions: emptyPermissions() }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return {
      ok: false,
      issues: [{ code: 'permissions-not-object', path: 'permissions', message: 'permissions 必须是对象' }],
    }
  }
  const source = input as Record<string, unknown>
  const issues: PermissionIssue[] = []
  const permissions = emptyPermissions()

  for (const key of Object.keys(source)) {
    if (!(KNOWN_PERMISSION_NAMES as readonly string[]).includes(key)) {
      issues.push({ code: 'unknown-permission', path: `permissions.${key}`, message: `未知权限：${key}` })
    }
  }

  for (const name of ['documentRead', 'documentWrite', 'clipboard', 'storage', 'ai'] as const) {
    if (!(name in source)) continue
    const value = source[name]
    if (typeof value !== 'boolean') {
      issues.push({ code: 'invalid-permission', path: `permissions.${name}`, message: `${name} 必须是布尔值` })
      continue
    }
    permissions[name] = value
  }

  if ('network' in source) {
    const value = source.network
    if (!Array.isArray(value)) {
      issues.push({ code: 'invalid-permission', path: 'permissions.network', message: 'network 必须是字符串数组' })
    } else {
      const domains = new Set<string>()
      value.forEach((domain, index) => {
        if (!isNormalizedDomain(domain)) {
          issues.push({
            code: 'invalid-network-domain',
            path: `permissions.network[${index}]`,
            message: 'network 只接受规范化域名（小写、无协议/路径/端口/通配符）',
          })
          return
        }
        domains.add(domain)
      })
      permissions.network = [...domains]
    }
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, permissions }
}

/** 插件声明与宿主权限模型的类型映射（仅类型层，运行时以 NormalizedPermissions 为准）。 */
export type DeclaredPermissions = PluginPermissions
