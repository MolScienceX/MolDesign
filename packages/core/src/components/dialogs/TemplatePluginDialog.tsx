import { useEffect, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import type { TemplatePlugin, TemplatePluginServices } from '../../../../../shared/templatePlugins'
import { templateService } from '../../services/template/templateService'

export function TemplatePluginDialog({ plugins, pluginId, service, onChange, onClose }: {
  plugins: TemplatePlugin[]
  pluginId?: string
  service: TemplatePluginServices
  onChange: (plugins: TemplatePlugin[]) => void
  onClose: () => void
}) {
  const plugin = plugins.find(({ id, enabled }) => id === pluginId && enabled)
  const closeButton = useRef<HTMLButtonElement>(null)
  const busyRef = useRef(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { closeButton.current?.focus() }, [])

  const act = async (operation: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setWorking(true)
    setError('')
    try {
      await operation()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      busyRef.current = false
      setWorking(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <section className="settings-center template-plugin-dialog" role="dialog" aria-modal="true"
        aria-label={plugin?.name ?? message('tools.templatePlugins')} onKeyDown={(event) => {
          if (event.key !== 'Escape' || busyRef.current) return
          event.stopPropagation()
          onClose()
        }}>
        <header><strong>{plugin?.name ?? message('tools.templatePlugins')}</strong>
          <button ref={closeButton} type="button" disabled={working} aria-label={message('shell.close')} onClick={onClose}>×</button>
        </header>
        <div className="template-plugin-list">
          {!plugin && <button type="button" disabled={working}
            onClick={() => void act(async () => onChange(await service.install()))}>{message('plugins.install')}</button>}
          {!plugin && plugins.length === 0 && <p>{message('plugins.empty')}</p>}
          {!plugin && plugins.map((entry) => (
            <div className="template-plugin-row" key={entry.id}>
              <div><strong>{entry.name}</strong><small>{entry.publisher} · {entry.version}</small></div>
              <button type="button" disabled={working} aria-pressed={entry.enabled}
                onClick={() => void act(async () => onChange(await service.setEnabled(entry.id, !entry.enabled)))}>
                {message(entry.enabled ? 'plugins.disable' : 'plugins.enable')}
              </button>
              <button type="button" disabled={working}
                onClick={() => void act(async () => onChange(await service.remove(entry.id)))}>{message('plugins.remove')}</button>
            </div>
          ))}
          {plugin && plugin.templates.map((template) => (
            <button key={template.id} type="button" disabled={working}
              onClick={() => void act(async () => {
                await templateService.select({ ...template, builtIn: false })
                onClose()
              })}>{template.name}</button>
          ))}
          {error && <p className="dialog-error" role="alert">{error}</p>}
        </div>
      </section>
    </div>
  )
}
