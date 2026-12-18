import { realpathSync } from 'node:fs'
import path from 'node:path'

/**
 * S02-01：Office 插入双路径授权检查（纯辅助逻辑，本任务不接 IPC）。
 *
 * 两条路径分别是：
 * - documentPath：Word/PowerPoint 目标文档，必须由用户通过保存/打开对话框选择；
 * - moleculePath：要嵌入的 `.mold` 分子文档，必须是当前已打开/已保存的文档。
 *
 * 设计要点：
 * - 两条路径分别返回结果，绝不合并成一个布尔值；
 * - 先 resolve/canonicalize（realpath）再查授权集合，防止 `..` 与符号链接绕过；
 * - 扩展名校验是必要条件，但不能替代授权；
 * - 目标不存在时只允许“受控创建路径”（按 resolve 后的绝对路径检查），
 *   不因为父目录已授权就放行任意子路径。
 */
export type OfficePathReason = 'unauthorized' | 'bad-extension'

export interface OfficePathAuthorization {
  /** 规范化后的绝对路径；不存在时是 resolve 结果。 */
  path: string
  authorized: boolean
  reason?: OfficePathReason
}

export interface OfficeInsertPaths {
  document: OfficePathAuthorization
  molecule: OfficePathAuthorization
}

export type OfficeHost = 'word' | 'powerpoint'

/**
 * 把用户/渲染层给出的路径规范化为绝对路径。
 * 存在时用 realpath 解析符号链接/重解析点；不存在时按 resolve 结果做受控创建检查。
 */
export function canonicalizeOfficePath(input: string, cwd: string = process.cwd()): string {
  const resolved = path.resolve(cwd, input)
  try {
    return realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

function checkOne(input: string, expectedExtension: string, isAuthorized: (canonicalPath: string) => boolean): OfficePathAuthorization {
  const canonical = canonicalizeOfficePath(input)
  if (path.extname(canonical).toLowerCase() !== expectedExtension) {
    return { path: canonical, authorized: false, reason: 'bad-extension' }
  }
  if (!isAuthorized(canonical)) {
    return { path: canonical, authorized: false, reason: 'unauthorized' }
  }
  return { path: canonical, authorized: true }
}

/** 分别检查 Office 目标文档与分子文档；调用方必须对两个结果都做判断。 */
export function checkOfficeInsertPaths(
  input: { host: OfficeHost; documentPath: string; moleculePath: string },
  isAuthorized: (canonicalPath: string) => boolean,
): OfficeInsertPaths {
  const documentExtension = input.host === 'word' ? '.docx' : '.pptx'
  return {
    document: checkOne(input.documentPath, documentExtension, isAuthorized),
    molecule: checkOne(input.moleculePath, '.mold', isAuthorized),
  }
}
