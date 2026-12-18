import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HOST_PLUGIN_API_VERSION,
  isApiVersionCompatible,
  isNormalizedDomain,
  normalizePermissions,
  parseSemver,
  validatePluginManifest,
} from '../../packages/core/src/plugins'

/**
 * P0-02：宿主 manifest/权限校验。
 * 只校验数据，不读取 `entry` 指向的代码，也不创建 Worker/iframe（源码静态断言见最后一条）。
 */

const VALID = {
  id: 'example.templates',
  name: '示例模板包',
  version: '0.1.0',
  apiVersion: HOST_PLUGIN_API_VERSION,
  publisher: 'example',
}

function codesOf(result: ReturnType<typeof validatePluginManifest>): string[] {
  return result.ok ? [] : result.errors.map((error) => error.code)
}

describe('插件 manifest 校验（P0-02）', () => {
  it('合法最小 manifest 通过，权限默认全部 false/空', () => {
    const result = validatePluginManifest(VALID)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.id).toBe('example.templates')
    expect(result.permissions).toEqual({
      documentRead: false,
      documentWrite: false,
      clipboard: false,
      storage: false,
      network: [],
      ai: false,
    })
  })

  it('缺字段被拒绝并返回稳定错误码', () => {
    expect(codesOf(validatePluginManifest({}))).toEqual(
      expect.arrayContaining(['invalid-id', 'invalid-name', 'invalid-version', 'invalid-api-version', 'invalid-publisher']),
    )
    expect(codesOf(validatePluginManifest(null))).toEqual(['manifest-not-object'])
  })

  it('未知顶级字段被拒绝', () => {
    expect(codesOf(validatePluginManifest({ ...VALID, script: 'evil.js' }))).toEqual(['unknown-field'])
  })

  it('id 必须是 3–64 位小写反向域名风格', () => {
    for (const id of ['ab', 'Upper.Case', 'has space', '-leading', 'a'.repeat(65), '中文.插件']) {
      expect(codesOf(validatePluginManifest({ ...VALID, id }))).toEqual(['invalid-id'])
    }
    expect(validatePluginManifest({ ...VALID, id: 'a.b.c' }).ok).toBe(true)
  })

  it('version/apiVersion 必须是 semver；主版本不兼容直接拒绝', () => {
    expect(codesOf(validatePluginManifest({ ...VALID, version: '1.0' }))).toEqual(['invalid-version'])
    expect(codesOf(validatePluginManifest({ ...VALID, apiVersion: 'x.y.z' }))).toEqual(['invalid-api-version'])
    expect(codesOf(validatePluginManifest({ ...VALID, apiVersion: '2.0.0' }))).toEqual(['api-version-incompatible'])
    expect(codesOf(validatePluginManifest({ ...VALID, apiVersion: '1.2.0' }))).toEqual(['api-version-incompatible'])
    expect(validatePluginManifest({ ...VALID, apiVersion: '1.0.1' }).ok).toBe(true)
  })

  it('entry 与模板文件拒绝绝对路径、..、反斜杠与 NUL', () => {
    for (const entry of ['../evil.js', '/abs/entry.js', 'C:\\evil.js', 'a\\b.js', 'a/../../b.js', 'a/./b.js', '']) {
      const result = validatePluginManifest({ ...VALID, entry })
      expect(codesOf(result)).toContain('invalid-entry')
    }
    expect(validatePluginManifest({ ...VALID, entry: 'dist/entry.js' }).ok).toBe(true)
  })

  it('贡献点类型/字段/重复 id 校验', () => {
    expect(codesOf(validatePluginManifest({
      ...VALID,
      contributions: [{ type: 'worker', id: 'x' }],
    }))).toEqual(['unknown-contribution-type'])

    expect(codesOf(validatePluginManifest({
      ...VALID,
      contributions: [{ type: 'template', id: 'benzene', name: '苯', category: 'Rings', file: '../evil.ket' }],
    }))).toEqual(['invalid-path'])

    expect(codesOf(validatePluginManifest({
      ...VALID,
      contributions: [
        { type: 'command', id: 'run', title: '运行' },
        { type: 'command', id: 'run', title: '再次运行' },
      ],
    }))).toEqual(['duplicate-contribution'])

    expect(codesOf(validatePluginManifest({
      ...VALID,
      contributions: [{ type: 'command', id: 'run', title: '正常', onClick: 'javascript:alert(1)' }],
    }))).toEqual(['unknown-field'])

    const valid = validatePluginManifest({
      ...VALID,
      contributions: [
        { type: 'template', id: 'benzene', name: '苯', category: 'Rings', file: 'templates/benzene.ket', keywords: ['芳环'] },
        { type: 'command', id: 'run', title: '运行' },
      ],
    })
    expect(valid.ok).toBe(true)
  })
})

describe('插件权限规范化（P0-02）', () => {
  it('六种权限都可显式声明', () => {
    const result = normalizePermissions({
      documentRead: true,
      documentWrite: true,
      clipboard: true,
      storage: true,
      ai: true,
      network: ['api.example.com', 'api.example.com', 'cdn.example.org'],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.permissions).toEqual({
      documentRead: true,
      documentWrite: true,
      clipboard: true,
      storage: true,
      ai: true,
      network: ['api.example.com', 'cdn.example.org'],
    })
  })

  it('未知权限与非布尔值被拒绝', () => {
    expect(normalizePermissions({ filesystem: true }).ok).toBe(false)
    const issues = normalizePermissions({ documentRead: 'yes' })
    expect(issues.ok).toBe(false)
    if (issues.ok) return
    expect(issues.issues.map((issue) => issue.code)).toEqual(['invalid-permission'])
  })

  it('network 只接受规范化域名', () => {
    for (const domain of ['https://api.example.com', 'api.example.com/path', 'API.example.com', '*.example.com', 'localhost', '127.0.0.1', 'api.example.com:443', '']) {
      expect(isNormalizedDomain(domain)).toBe(false)
    }
    for (const domain of ['api.example.com', 'a-b.c-d.org', 'x.y']) {
      expect(isNormalizedDomain(domain)).toBe(true)
    }
  })

  it('未声明 permissions 等价于全部关闭', () => {
    expect(normalizePermissions(undefined).ok).toBe(true)
    if (!normalizePermissions(undefined).ok) return
    expect(normalizePermissions(undefined)).toEqual({
      ok: true,
      permissions: {
        documentRead: false,
        documentWrite: false,
        clipboard: false,
        storage: false,
        network: [],
        ai: false,
      },
    })
  })
})

describe('API 版本兼容规则（P0-02）', () => {
  it('semver 解析严格', () => {
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 })
    for (const value of ['1.2', 'v1.2.3', '1.2.3-beta', '01.2.3']) {
      expect(parseSemver(value)).toBeNull()
    }
  })

  it('主版本必须相等，宿主次版本必须 >= 插件要求', () => {
    expect(isApiVersionCompatible('1.0.0')).toBe(true)
    expect(isApiVersionCompatible('1.0.9')).toBe(true)
    expect(isApiVersionCompatible('1.1.0')).toBe(true)
    expect(isApiVersionCompatible('1.2.0')).toBe(false)
    expect(isApiVersionCompatible('0.9.0')).toBe(false)
    expect(isApiVersionCompatible('2.0.0')).toBe(false)
    expect(isApiVersionCompatible('bad')).toBe(false)
  })
})

describe('校验器不加载插件代码（P0-02）', () => {
  it('plugins 目录源码不含文件系统/Worker/iframe/动态 import', () => {
    const directory = path.resolve('packages/core/src/plugins')
    for (const file of ['apiVersion.ts', 'permissions.ts', 'manifest.ts', 'index.ts']) {
      const text = readFileSync(path.join(directory, file), 'utf8')
      expect(text).not.toMatch(/node:fs|readFile|new Worker|document\.createElement\('iframe'\)|import\(/)
      expect(text).not.toMatch(/from\s+['"]ketcher-/)
    }
  })
})
