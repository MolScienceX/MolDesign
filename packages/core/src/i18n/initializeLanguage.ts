import { normalizeLocale, setSessionLocale } from '../../../../shared/i18n'
import type { StoreServices } from '../platform/types'

export async function initializeLanguage(store: StoreServices): Promise<void> {
  let language: unknown
  try { language = (await store.getLanguage?.())?.active } catch (error) { console.warn('无法读取界面语言', error) }
  const locale = normalizeLocale(language)
  setSessionLocale(locale)
  document.documentElement.lang = locale
}
