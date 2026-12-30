import { PRODUCT_FULL_NAME } from '../../../../../shared/branding'
import { message } from '../../../../../shared/i18n'
import { getPlatform } from '../../platform'
import logoUrl from '../../../../../resources/logo.svg'

export interface ShellDocumentTab {
  id: string
  name: string
  dirty: boolean
  draftSaveFailed?: boolean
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

export function CaptionIcon({ kind }: { kind: 'minimize' | 'maximize' | 'close' }) {
  const paths = {
    minimize: 'M2 7h10',
    maximize: 'M2.5 2.5h9v9h-9z',
    close: 'M2.5 2.5l9 9m0-9-9 9',
  }
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d={paths[kind]} />
    </svg>
  )
}

type WindowAction = 'minimize' | 'maximize' | 'close'

function WindowControls({ onAction }: { onAction: (action: WindowAction) => Promise<void> }) {
  return (
    <div className="window-controls">
      <button type="button" title={message('shell.minimize')} aria-label={message('shell.minimize')} onClick={() => { void onAction('minimize') }}><CaptionIcon kind="minimize" /></button>
      <button type="button" title={message('shell.maximizeRestore')} aria-label={message('shell.maximizeRestore')} onClick={() => { void onAction('maximize') }}><CaptionIcon kind="maximize" /></button>
      <button type="button" className="window-close" title={message('shell.close')} aria-label={message('shell.close')} onClick={() => { void onAction('close') }}><CaptionIcon kind="close" /></button>
    </div>
  )
}

export function WindowBrand({ title, titleId }: { title: string; titleId?: string }) {
  return (
    <div className="shell-brand">
      <img src={logoUrl} alt="" draggable={false} />
      <strong data-testid={titleId}>{title}</strong>
    </div>
  )
}

export function ResultTitleBar({ title, titleId, api, children }: {
  title: string
  titleId: string
  api: Record<WindowAction, () => Promise<void>>
  children?: React.ReactNode
}) {
  return (
    <header className="shell-titlebar result-titlebar">
      <WindowBrand title={title} titleId={titleId} />
      {children}
      <WindowControls onAction={action => api[action]()} />
    </header>
  )
}

export function TitleBar({ tabs, activeId, onActivate, onClose, onTabContextMenu, onNew, onOpen }: TitleBarProps) {
  return (
    <header className="shell-titlebar">
      <WindowBrand title={PRODUCT_FULL_NAME} />
      <div className="document-tabs" role="tablist" aria-label={message('shell.documentTabs')}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`document-tab ${tab.id === activeId ? 'active' : ''}${tab.draftSaveFailed ? ' has-draft-warning' : ''}`}
            role="tab"
            aria-selected={tab.id === activeId}
            aria-describedby={tab.draftSaveFailed ? `draft-warning-${tab.id}` : undefined}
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
            {tab.draftSaveFailed && (
              <span
                id={`draft-warning-${tab.id}`}
                className="document-tab-draft-warning"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                data-testid="draft-save-warning"
                title={message('draft.saveFailed', '草稿未保存，将自动重试')}
              >
                {message('draft.saveFailed', '草稿未保存，将自动重试')}
              </span>
            )}
            <button type="button" className="document-tab-close" title={message('shell.closeTab')} aria-label={message('shell.closeTab')} onClick={() => onClose(tab.id)}>×</button>
          </div>
        ))}
        <button type="button" className="new-document-button" title={message('shell.newDocument')} aria-label={message('shell.newDocument')} data-testid="new-document-tab" onClick={onNew}>＋</button>
        <button type="button" className="open-document-button" title={message('shell.openFile')} aria-label={message('shell.openFile')} onClick={onOpen}>▾</button>
      </div>
      {getPlatform().capabilities.windowControls && (
        <WindowControls onAction={action => getPlatform().window.windowControl(action)} />
      )}
    </header>
  )
}
