import { useEffect, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import type { TemplatePlugin, TemplatePluginServices } from '../../../../../shared/templatePlugins'
import { templateService } from '../../services/template/templateService'

export function TemplatePluginDialog({ plugins, pluginId, service, onChange, onOpenNmr, onClose }: {
  plugins: TemplatePlugin[]
  pluginId?: string
  service: TemplatePluginServices
  onChange: (plugins: TemplatePlugin[]) => void
  onOpenNmr: () => void
  onClose: () => void
}) {
  const plugin = plugins.find(({ id }) => id === pluginId)
  const closeButton = useRef<HTMLButtonElement>(null)
  const busyRef = useRef(false)
  const [working, setWorking] = useState(false)
  const [installed, setInstalled] = useState('')
  const [error, setError] = useState('')

  useEffect(() => { closeButton.current?.focus() }, [])

  const act = async (operation: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setWorking(true)
    setInstalled('')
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
            onClick={() => void act(async () => {
              const list = await service.install()
              const added = list.find(entry => !plugins.some(old => old.id === entry.id && old.version === entry.version))
              if (added) setInstalled(added.name)
              onChange(list)
            })}>{message('plugins.install')}</button>}
          {!plugin && <button type="button" disabled={working} onClick={onOpenNmr}>MolSpect-NMR-offline</button>}
          {installed && <p role="status">{installed} · {message('plugins.installedHint')}</p>}
          {plugin && (
            <div className="template-plugin-row" key={plugin.id}>
              <div><strong>{plugin.name}</strong><small>{plugin.publisher} · {plugin.version}</small></div>
              <button type="button" disabled={working} aria-pressed={plugin.enabled}
                onClick={() => void act(async () => onChange(await service.setEnabled(plugin.id, !plugin.enabled)))}>
                {message(plugin.enabled ? 'plugins.disable' : 'plugins.enable')}
              </button>
              <button type="button" disabled={working}
                onClick={() => void act(async () => { onChange(await service.remove(plugin.id)); onClose() })}>{message('plugins.remove')}</button>
            </div>
          )}
          {plugin?.enabled && plugin.templates.map((template) => (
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
