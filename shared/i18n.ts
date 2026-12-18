import { messages as chinese } from './locales/zh-CN'
import { messages as english } from './locales/en'

export const supportedLocales = ['zh-CN', 'en'] as const
export type UiLocale = typeof supportedLocales[number]
const catalogs: Record<UiLocale, Readonly<Record<string, string>>> = { 'zh-CN': chinese, en: english }
export const localeNames: Record<UiLocale, string> = { 'zh-CN': '简体中文', en: 'English' }
export interface LanguagePreference { active: UiLocale; preferred: UiLocale }
export function normalizeLocale(value: unknown): UiLocale {
  return supportedLocales.find((locale) => locale === value) ?? 'zh-CN'
}

let active: UiLocale = 'zh-CN'
export function setSessionLocale(locale: UiLocale): void { active = locale }
export function sessionLocale(): UiLocale { return active }
export function message(key: string, chineseFallback = key, locale = active): string {
  const catalog = catalogs[locale]
  if (Object.hasOwn(catalog, key)) return catalog[key]
  return Object.hasOwn(chinese, key) ? catalogs['zh-CN'][key] : chineseFallback
}
