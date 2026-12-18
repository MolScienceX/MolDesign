import { PRODUCT_FULL_NAME } from '../../../../../shared/branding'
import { message } from '../../../../../shared/i18n'
import { getPlatform } from '../../platform'
import logoUrl from '../../../../../resources/logo.svg'

export interface ShellDocumentTab {
  id: string
  name: string
  dirty: boolean
}

interface TitleBarProps {
  tabs: ShellDocumentTab[]
  activeId: string
  onActivate: (id: string) => void
  onClose: (id: string) => void
  onTabContextMenu: (id: string, x: number, y: number) => void
  onNew: () => void
  onOpen: () => void
}

export function TitleBar({ tabs, activeId, onActivate, onClose, onTabContextMenu, onNew, onOpen }: TitleBarProps) {
  return (
    <header className="shell-titlebar">
      <div className="shell-brand">
        <img src={logoUrl} alt="" />
        <strong>{PRODUCT_FULL_NAME}</strong>
      </div>
      <div className="document-tabs" role="tablist" aria-label={message('shell.documentTabs')}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`document-tab ${tab.id === activeId ? 'active' : ''}`}
            role="tab"
            aria-selected={tab.id === activeId}
            data-testid={`document-tab-${tab.id}`}
          >
            <button
              type="button"
              className="document-tab-name"
              onClick={() => onActivate(tab.id)}
              onContextMenu={(event) => {
                event.preventDefault()
                onTabContextMenu(tab.id, event.clientX, event.clientY)
              }}
            >
              <span>{tab.dirty ? '*' : ''}{tab.name === '未命名' ? message('document.untitled') : tab.name}</span>
            </button>
            <button type="button" className="document-tab-close" title={message('shell.closeTab')} aria-label={message('shell.closeTab')} onClick={() => onClose(tab.id)}>×</button>
          </div>
        ))}
        <button type="button" className="new-document-button" title={message('shell.newDocument')} aria-label={message('shell.newDocument')} data-testid="new-document-tab" onClick={onNew}>＋</button>
        <button type="button" className="open-document-button" title={message('shell.openFile')} aria-label={message('shell.openFile')} onClick={onOpen}>▾</button>
      </div>
      {getPlatform().capabilities.windowControls && (
        <div className="window-controls">
          <button type="button" title={message('shell.minimize')} aria-label={message('shell.minimize')} onClick={() => { void getPlatform().window.windowControl('minimize') }}>—</button>
          <button type="button" title={message('shell.maximizeRestore')} aria-label={message('shell.maximizeRestore')} onClick={() => { void getPlatform().window.windowControl('maximize') }}>▢</button>
          <button type="button" title={message('shell.close')} aria-label={message('shell.close')} className="window-close" onClick={() => { void getPlatform().window.windowControl('close') }}>×</button>
        </div>
      )}
    </header>
  )
}
