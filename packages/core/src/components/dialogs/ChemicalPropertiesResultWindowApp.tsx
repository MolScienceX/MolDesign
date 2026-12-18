import { useEffect, useState } from 'react'
import { message, setSessionLocale, type UiLocale } from '../../../../../shared/i18n'
import { ChemicalPropertiesResult } from './ChemicalPropertiesResult'
import { chemicalPropertiesText } from './chemicalPropertiesText'
import type { ChemicalPropertiesResultWindowApi } from './chemicalPropertiesResultWindowApi'
import type { ChemicalPropertiesState } from '../../ketcher/chemicalPropertiesRequest'

/** 基本属性独立只读窗的渲染根；窗口只显示主窗送来的同一份请求结果。 */
export function ChemicalPropertiesResultWindowApp({ api }: { api: ChemicalPropertiesResultWindowApi }) {
  const [state, setState] = useState<ChemicalPropertiesState | null>(null)
  const [locale, setLocale] = useState<UiLocale>('zh-CN')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    const unsubscribe = api.onState((next) => {
      if (!cancelled) setState(next)
    })
    void api.getInit().then((init) => {
      if (cancelled || !init) return
      setSessionLocale(init.locale)
      document.documentElement.lang = init.locale
      setLocale(init.locale)
      setState(init.state)
      setReady(true)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [api])

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      void api.close()
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [api])

  const text = chemicalPropertiesText[locale]
  return (
    <div className="properties-native-result" data-testid="properties-native-result">
      <header className="properties-native-toolbar">
        <strong data-testid="properties-native-title">{text.title}</strong>
      </header>
      <main className="properties-native-body" tabIndex={0}>
        {ready
          ? <ChemicalPropertiesResult state={state} locale={locale} />
          : <p className="properties-native-loading" role="status">{message('structure.compute', '基本属性')}…</p>}
      </main>
    </div>
  )
}
