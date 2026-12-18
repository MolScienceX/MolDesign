import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { canonicalizeOfficePath, checkOfficeInsertPaths } from '../../shells/electron/main/officeAuthorization'

let directory: string
const authorized = new Set<string>()
const isAuthorized = (candidate: string) => authorized.has(path.resolve(candidate))

beforeEach(() => {
  // On macOS the temporary path may be under /var, which resolves to /private/var.
  directory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'moldesign-office-auth-')))
  authorized.clear()
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

function file(name: string): string {
  const target = path.join(directory, name)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, 'x')
  return target
}

describe('Office 双路径授权检查（S02-01）', () => {
  it('两个路径都未授权时分别报告 unauthorized', () => {
    const doc = file('target.docx')
    const mold = file('doc.mold')
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, isAuthorized)
    expect(result.document).toEqual({ path: doc, authorized: false, reason: 'unauthorized' })
    expect(result.molecule).toEqual({ path: mold, authorized: false, reason: 'unauthorized' })
  })

  it('只授权文档路径时分子路径仍失败（不合并布尔值）', () => {
    const doc = file('target.docx')
    const mold = file('doc.mold')
    authorized.add(path.resolve(doc))
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, isAuthorized)
    expect(result.document.authorized).toBe(true)
    expect(result.molecule.authorized).toBe(false)
    expect(result.molecule.reason).toBe('unauthorized')
  })

  it('双路径授权通过，并保持规范化绝对路径', () => {
    const doc = file('target.docx')
    const mold = file('doc.mold')
    authorized.add(path.resolve(doc))
    authorized.add(path.resolve(mold))
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, isAuthorized)
    expect(result.document).toEqual({ path: path.resolve(doc), authorized: true })
    expect(result.molecule).toEqual({ path: path.resolve(mold), authorized: true })
  })

  it('相对路径按 cwd resolve 后检查，不会因为相对写法绕过', () => {
    const doc = file('target.docx')
    const mold = file('doc.mold')
    const cwd = process.cwd()
    const relativeDoc = path.relative(cwd, doc)
    const relativeMold = path.relative(cwd, mold)
    authorized.add(path.resolve(doc))
    authorized.add(path.resolve(mold))
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: relativeDoc, moleculePath: relativeMold }, isAuthorized)
    expect(result.document.path).toBe(path.resolve(doc))
    expect(result.molecule.path).toBe(path.resolve(mold))
    expect(result.document.authorized).toBe(true)
    expect(result.molecule.authorized).toBe(true)
  })

  it('错误扩展名分别失败：docx/pptx 与 mold', () => {
    const doc = file('target.pptx')
    const mold = file('doc.docx')
    authorized.add(path.resolve(doc))
    authorized.add(path.resolve(mold))
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, isAuthorized)
    expect(result.document.reason).toBe('bad-extension')
    expect(result.molecule.reason).toBe('bad-extension')
  })

  it('目标不存在时按受控创建路径检查，不会因父目录授权而放行', () => {
    const parent = path.join(directory, 'out')
    mkdirSync(parent, { recursive: true })
    authorized.add(path.resolve(parent))
    const doc = path.join(parent, 'created.docx')
    const mold = path.join(parent, 'created.mold')
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, isAuthorized)
    expect(result.document.path).toBe(path.resolve(doc))
    expect(result.document.authorized).toBe(false)
    expect(result.molecule.authorized).toBe(false)
  })

  it('符号链接按 realpath 目标检查（无法创建链接时跳过并说明）', () => {
    const real = file('real.docx')
    const link = path.join(directory, 'link.docx')
    try {
      symlinkSync(real, link, 'file')
    } catch {
      expect(true).toBe(true) // Windows 缺少符号链接权限时无法构造该用例
      return
    }
    // 只授权真实文件：通过链接访问必须被视为已授权（指向同一目标）
    authorized.add(path.resolve(real))
    expect(canonicalizeOfficePath(link)).toBe(path.resolve(real))
    const result = checkOfficeInsertPaths({ host: 'word', documentPath: link, moleculePath: file('doc.mold') }, isAuthorized)
    expect(result.document.authorized).toBe(true)

    // 只授权链接字面路径、不授权目标：仍需按目标判断，防止链接绕过
    authorized.clear()
    authorized.add(path.resolve(link))
    const bypass = checkOfficeInsertPaths({ host: 'word', documentPath: link, moleculePath: file('doc.mold') }, isAuthorized)
    expect(bypass.document.authorized).toBe(false)
    expect(bypass.document.reason).toBe('unauthorized')
  })

  it('LRU 淘汰后必须重新授权', () => {
    const doc = file('target.docx')
    const mold = file('doc.mold')
    const cache = new Map<string, true>()
    const lru = (candidate: string) => cache.has(path.resolve(candidate))
    const authorize = (candidate: string) => {
      const key = path.resolve(candidate)
      cache.delete(key)
      cache.set(key, true)
      while (cache.size > 2) {
        const oldest = cache.keys().next().value
        if (oldest === undefined) break
        cache.delete(oldest)
      }
    }
    authorize(doc)
    authorize(mold)
    expect(checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, lru).document.authorized).toBe(true)
    // 再授权第三个路径，最老的 doc 被淘汰
    authorize(file('other.docx'))
    expect(checkOfficeInsertPaths({ host: 'word', documentPath: doc, moleculePath: mold }, lru).document.authorized).toBe(false)
  })
})
