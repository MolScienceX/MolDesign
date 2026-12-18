import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { supportedLocales, type UiLocale } from '../../../shared/i18n'

const MAX_INSTALLER_LANGUAGE_BYTES = 64

/** 安装器写入的值只接受白名单内的界面语言；其余一律视为无值。 */
export function parseInstallerLanguage(value: unknown): UiLocale | null {
  if (typeof value !== 'string') return null
  const normalized = value.replace(/^\uFEFF/, '').trim()
  return supportedLocales.find((locale) => locale === normalized) ?? null
}

/** 安装语言文件由 NSIS 写到 resources 下；缺失、超限或不可读都按无值处理。 */
export function readInstallerLanguage(filePath: string | null | undefined): UiLocale | null {
  if (!filePath) return null
  let descriptor: number | null = null
  try {
    const stats = statSync(filePath)
    if (!stats.isFile() || stats.size > MAX_INSTALLER_LANGUAGE_BYTES) return null
    descriptor = openSync(filePath, 'r')
    const buffer = Buffer.alloc(MAX_INSTALLER_LANGUAGE_BYTES)
    const bytes = readSync(descriptor, buffer, 0, MAX_INSTALLER_LANGUAGE_BYTES, 0)
    return parseInstallerLanguage(buffer.subarray(0, bytes).toString('utf8'))
  } catch {
    return null
  } finally {
    if (descriptor !== null) {
      try { closeSync(descriptor) } catch { /* 读取失败时关闭句柄也不影响结果 */ }
    }
  }
}

export type LanguageSource = 'preference' | 'installer' | 'default'

export interface InitialLanguage {
  locale: UiLocale
  source: LanguageSource
}

/**
 * 首启语言按「本用户已有有效偏好 → 安装器语言 → 简中」顺序决定。
 * 只读取，不写入偏好；用户显式选择仍由 preferences:set-language 保存。
 */
export function resolveInitialLanguage(preference: unknown, installerLanguage: unknown): InitialLanguage {
  const preferred = supportedLocales.find((locale) => locale === preference)
  if (preferred) return { locale: preferred, source: 'preference' }
  const installed = parseInstallerLanguage(installerLanguage)
  if (installed) return { locale: installed, source: 'installer' }
  return { locale: 'zh-CN', source: 'default' }
}
