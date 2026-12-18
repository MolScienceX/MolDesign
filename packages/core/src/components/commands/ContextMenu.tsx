import { useEffect, useRef, useState } from 'react'
import { getPlatform } from '../../platform'
import { runContextAction } from '../../services/contextMenu/contextMenuActions'
import { contextMenuGroups, type MenuEntry } from '../../services/contextMenu/menuSchema'
import type { HitResult } from '../../services/contextMenu/contextMenuService'

interface ContextMenuProps {
  hit: HitResult
  x: number
  y: number
  onClose: () => void
  onError: (error: unknown) => void
}

export function ContextMenu({ hit, x, y, onClose, onError }: ContextMenuProps) {
  const [canPaste, setCanPaste] = useState(true)
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void Promise.all([
      getPlatform().clipboard.readKetClipboard().catch(() => ''),
      getPlatform().clipboard.readTextClipboard().catch(() => ''),
    ]).then(([ket, text]) => setCanPaste(Boolean(ket || text)))
    rootRef.current?.focus()
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (openSubmenu) setOpenSubmenu(null)
        else onClose()
        event.preventDefault()
        return
      }
      const items = [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]
        .filter((item) => item.getClientRects().length > 0)
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const direction = event.key === 'ArrowDown' ? 1 : -1
        items[(current + direction + items.length) % items.length]?.focus()
        event.preventDefault()
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        const active = document.activeElement as HTMLButtonElement | null
        if (event.key === 'ArrowRight' && active?.getAttribute('aria-haspopup') === 'menu') {
          active.click()
          requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('.context-submenu [role="menuitem"]')?.focus())
        } else if (event.key === 'ArrowLeft' && openSubmenu) {
          setOpenSubmenu(null)
          items.find((item) => item.getAttribute('aria-haspopup') === 'menu')?.focus()
        }
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', handleKeys, true)
    return () => window.removeEventListener('keydown', handleKeys, true)
  }, [onClose, openSubmenu])

  const run = (entry: MenuEntry) => {
    if (entry.enabled === false) return
    if (entry.children) {
      setOpenSubmenu(openSubmenu === entry.id ? null : entry.id)
      return
    }
    void runContextAction(entry.id, hit).then(onClose).catch(onError)
  }

  const left = Math.max(8, Math.min(x, window.innerWidth - 280))
  const top = Math.max(8, Math.min(y, window.innerHeight - 440))
  const groups = contextMenuGroups(hit, canPaste)
  return (
    <div
      ref={rootRef}
      className="context-menu"
      role="menu"
      data-testid="context-menu"
      style={{ left, top }}
      tabIndex={-1}
      onContextMenu={(event) => event.preventDefault()}
    >
      {groups.map((entries, groupIndex) => (
        <div className="context-menu-group" key={groupIndex}>
          {entries.map((entry) => (
            <div className="context-menu-item-wrap" key={entry.id}>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                disabled={entry.enabled === false}
                aria-haspopup={entry.children ? 'menu' : undefined}
                onClick={() => run(entry)}
              >
                <span>{entry.title}</span>
                <kbd>{entry.children ? '▶' : entry.shortcut ?? ''}</kbd>
              </button>
              {entry.children && openSubmenu === entry.id && (
                <div className="context-submenu">
                  {entry.children.map((child) => (
                    <button type="button" role="menuitem" key={child.id} className="context-menu-item" onClick={() => run(child)}>
                      <span className="context-label">{child.color && <span className="context-color-dot" style={{ background: child.color }} />}{child.title}</span><kbd>{child.shortcut ?? ''}</kbd>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
