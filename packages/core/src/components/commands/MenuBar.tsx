import { usePackageMode, unavailableReason } from '../../services/nmr/packageStatus'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { allCommands, commandById, commandsForZone, menuGroups, type Command } from '../../services/commands/commandRegistry'
import { toolGroups } from '../../services/commands/toolCatalog'
import { useToolPress } from './useToolPress'
import { ShellIcon } from '../shell/ShellIcon'
import { saveInlineTextSelection } from '../../ketcher/editorService'
import { localeNames, message, sessionLocale, supportedLocales, type UiLocale } from '../../../../../shared/i18n'
import { getPlatform } from '../../platform'
import { DEFAULT_COMMAND_LAYOUT, moveCommand, normalizeCommandLayout, pinCommand, unpinCommand } from '../../../../../shared/commandLayout'

interface MenuBarProps {
  onRun: (command: Command, trigger?: HTMLButtonElement) => void
  pluginCommands?: readonly Command[]
  installedPlugins?: readonly Command[]
  /** 固定后的「字体与排列」整条横框；由 App 渲染并传入，复用画布上的同一组件。 */
  textFormatToolbar?: ReactNode
}

function ToolbarButton({ expand, onClick, onKeyDown, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  expand?: () => void
}) {
  const { onPointerDown, suppressClick } = useToolPress(() => expand?.())
  return <button {...props} type="button" className={expand ? 'tool-options' : undefined}
    onPointerDown={expand ? onPointerDown : undefined}
    onClick={event => {
      if (!expand || !event.detail || !suppressClick.current) onClick?.(event)
    }}
    onKeyDown={event => {
      if (expand && event.key === 'ArrowDown' && !event.repeat) {
        event.preventDefault()
        expand()
      } else onKeyDown?.(event)
    }} />
}

interface ToolbarGroup {
  id: string
  title: string
  commands: Command[]
}

const commandTestIds: Record<string, string> = {
  'structure.layout': 'mold-layout',
  'structure.aromatize': 'mold-aromatize',
  'tools.styles': 'mold-app-settings',
}

// 左栏每个工具按钮都注册了同名命令，按 ID 即可对上。下列入口与面板里的工具不是同一个 ID，
// 但指向同一功能，在这里写明对应的面板入口。
const panelEquivalentCommands = new Map<string, string>([
  ['tools.templates', 'template.library'],
  ['draw.text', 'text'],
  ['edit.rotate', 'reaction.rotate'],
  ['tools.periodic', 'mold-period-table'],
  ['view.zoomIn', 'mold-zoom-in'],
  ['view.zoomOut', 'mold-zoom-out'],
  ['view.zoomReset', 'mold-zoom-default'],
  ['view.zoomFit', 'mold-zoom-fit'],
  ['view.grid', 'mold-grid-toggle'],
])

/** 左、右、下栏已经提供的功能，「更多功能」不再重复列出。 */
export function providedByPanel(command: Pick<Command, 'id'>): boolean {
  return panelEquivalentCommands.has(command.id) || toolGroups.some((group) => group.buttons.some((button) => button.id === command.id))
}

const priorityGroups = new Set(['group.nmr', 'structure.compute', 'help.feedback', 'text.format'])
/** 固定「字体与排列」时顶栏承载整条文字格式横框，而不是一个图标。 */
const TEXT_FORMAT_GROUP = 'text.format'
/**
 * AC-015.3：打开／关闭标签页从「更多功能」的常规列表排除；它们继续从文件／窗口和快捷键使用。
 * 图形排布默认固定在顶栏，因此常规列表不会重复；用户主动移除后仍出现在列表里，供整组加回。
 */
const moreListExcludedCommands = new Set(['file.new', 'file.close'])
const dragType = 'application/x-moldesign-command'

function commandGroups(commands: Command[], forMenu = false): Array<[string, Command[]]> {
  const groups = new Map<string, Command[]>()
  for (const command of commands) {
    const key = (forMenu ? undefined : command.toolbarGroup) ?? command.menuPath[1] ?? command.id
    groups.set(key, [...(groups.get(key) ?? []), command])
  }
  return [...groups]
}

export function toolbarGroups(): ToolbarGroup[] {
  return ([1, 2, 3] as const).flatMap((zone) => commandGroups(commandsForZone(zone)).map(([id, commands]) => ({
    id,
    title: message(id, commands[0].title),
    commands,
  })))
}

const noPluginCommands: readonly Command[] = []

export function MenuBar({ onRun, pluginCommands = noPluginCommands, installedPlugins = noPluginCommands, textFormatToolbar }: MenuBarProps) {
  usePackageMode()
  const reason = (command: Command) => command.toolbarGroup === 'group.nmr' ? unavailableReason(sessionLocale() === 'en') : undefined
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null)
  const [lastTool, setLastTool] = useState<Record<string, string>>({})
  const [openToolbar, setOpenToolbar] = useState<string | null>(null)
  const [preferredLanguage, setPreferredLanguage] = useState<UiLocale>(sessionLocale)
  const [languageSaving, setLanguageSaving] = useState(false)
  const [languageError, setLanguageError] = useState('')
  const languageAvailable = Boolean(getPlatform().store.setLanguage)
  // 右键菜单挂在哪个固定项上
  const [contextMenu, setContextMenu] = useState<string | null>(null)
  const [, setCommandRevision] = useState(0)
  const pinnedRef = useRef<HTMLDivElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const moreTriggerRef = useRef<HTMLButtonElement>(null)
  const [overflowIds, setOverflowIds] = useState<string[]>([])
  const [pinnedIds, setPinnedIds] = useState<string[]>([...DEFAULT_COMMAND_LAYOUT])
  const availableGroups = useMemo(() => toolbarGroups(), [])
  const groups = useMemo(() => pinnedIds.flatMap((id) => {
    const group = availableGroups.find((candidate) => candidate.id === id)
    if (group) return [group]
    const command = [...allCommands(), ...pluginCommands].find((candidate) => candidate.id === id)
    return command ? [{ id, title: command.title, commands: [command] }] : []
  }), [availableGroups, pinnedIds, pluginCommands])

  useEffect(() => {
    let active = true
    const store = getPlatform().store
    if (store.getCommandLayout) {
      void store.getCommandLayout().then((layout) => {
        if (active) setPinnedIds(normalizeCommandLayout(layout))
      }).catch(() => undefined)
    }
    return () => { active = false }
  }, [])

  const saveLayout = (next: string[]) => {
    if (next === pinnedIds) return
    setPinnedIds(next)
    void getPlatform().store.setCommandLayout?.(next).catch(() => {
      window.dispatchEvent(new CustomEvent('moldesign:tool-error', { detail: message('shell.layoutSaveError') }))
    })
  }

  useEffect(() => {
    let active = true
    const store = getPlatform().store
    void store.getLanguage?.().then((value) => { if (active) setPreferredLanguage(value.preferred) }).catch(() => undefined)
    return () => { active = false }
  }, [])

  const chooseLanguage = async (locale: UiLocale) => {
    setLanguageSaving(true)
    try {
      await getPlatform().store.setLanguage?.(locale)
      setPreferredLanguage(locale)
      setLanguageError('')
    } catch {
      setLanguageError(message('settings.saveError'))
    } finally {
      setLanguageSaving(false)
    }
  }

  const textFormatMounted = Boolean(textFormatToolbar)
  useLayoutEffect(() => {
    const strip = pinnedRef.current
    if (!strip) return
    const elements = [...strip.querySelectorAll<HTMLElement>('[data-toolbar-group]')]
    const priority = groups.map((group, index) => ({
      group,
      index,
      essential: group.commands[0].toolbarZone === 1 || priorityGroups.has(group.id),
    })).sort((a, b) => Number(b.essential) - Number(a.essential) || a.index - b.index)
    const compute = () => {
      const available = strip.getBoundingClientRect().width
      const gap = Number.parseFloat(getComputedStyle(strip).columnGap)
      let used = 0
      const collapsed: string[] = []
      for (const { group, index } of priority) {
        const width = elements[index].getBoundingClientRect().width + (used > 0 ? gap : 0)
        if (used + width > available) collapsed.push(group.id)
        else used += width
      }
      setOverflowIds((current) => current.length === collapsed.length && current.every((id, index) => id === collapsed[index]) ? current : collapsed)
    }
    const observer = new ResizeObserver(compute)
    observer.observe(strip)
    elements.forEach((element) => observer.observe(element))
    compute()
    return () => observer.disconnect()
  }, [groups, textFormatMounted])

  useLayoutEffect(() => {
    if ((!openToolbar || openToolbar === 'overflow') && !contextMenu) return
    const popup = pinnedRef.current?.querySelector<HTMLElement>('.toolbar-dropdown')
    if (!popup) {
      setOpenToolbar(null)
      setContextMenu(null)
      moreTriggerRef.current?.focus()
      return
    }
    const align = () => {
      const anchor = popup.parentElement!.getBoundingClientRect()
      popup.style.left = `${Math.min(0, document.documentElement.clientWidth - 8 - anchor.left - popup.offsetWidth)}px`
    }
    align()
    window.addEventListener('resize', align)
    return () => window.removeEventListener('resize', align)
  }, [openToolbar, overflowIds, contextMenu])

  useEffect(() => {
    // 菜单打开后焦点落在第一项，Esc 才能把焦点交还给图标
    if (!contextMenu) return
    pinnedRef.current?.querySelector<HTMLElement>('.toolbar-context-menu [role="menuitem"]')?.focus()
  }, [contextMenu])

  // 右键菜单是否打开。外点拦截挂在 window 捕获阶段、不随渲染重挂，从这里读最新状态。
  const contextMenuRef = useRef<string | null>(null)
  useLayoutEffect(() => { contextMenuRef.current = contextMenu }, [contextMenu])

  // 点到别处时收起各类弹层
  const closePopups = useCallback((event: PointerEvent) => {
    const target = event.target as Element
    if (!target.closest('.full-menu')) {
      setOpenGroup(null)
      setOpenSubmenu(null)
    }
    if (!target.closest('.toolbar-command')) setOpenToolbar(null)
    if (!target.closest('.toolbar-context-menu')) setContextMenu(null)
  }, [])

  useEffect(() => {
    const updateCommands = () => setCommandRevision((value) => value + 1)
    window.addEventListener('moldesign:selection-change', updateCommands)
    window.addEventListener('moldesign:tool-change', updateCommands)
    document.addEventListener('pointerdown', closePopups)
    return () => {
      window.removeEventListener('moldesign:selection-change', updateCommands)
      window.removeEventListener('moldesign:tool-change', updateCommands)
      document.removeEventListener('pointerdown', closePopups)
    }
  }, [closePopups])

  // 右键菜单打开时，菜单外的按下只用于取消。编辑器在 document 上监听 mousedown、mouseup，等冒泡
  // 阶段才关菜单，这一对按下和抬起已经进了编辑器（激活 O 工具时会多出一个原子）。所以在 window
  // 捕获阶段把整段按下—抬起—点击拦在编辑器之前，只关菜单；手势结束后不留任何拦截。
  useEffect(() => {
    const consume = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const outsideMenu = (event: Event) => !(event.target as Element | null)?.closest('.toolbar-context-menu')
    // 本次取消手势。released：已经抬起，只等同一手势尾部的 click 或 contextmenu
    let gesture: { pointerId: number; released: boolean } | null = null
    let settle = 0
    const end = () => {
      window.clearTimeout(settle)
      gesture = null
    }
    const onPointerDown = (event: PointerEvent) => {
      // 上一次手势没有以 click 收尾（例如拖出窗口后松开）：新的按下是独立操作，不再拦截
      if (gesture?.released) end()
      if (gesture) return consume(event)
      if (!contextMenuRef.current || !outsideMenu(event)) return
      gesture = { pointerId: event.pointerId, released: false }
      consume(event)
      closePopups(event)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return
      consume(event)
      gesture.released = true
      settle = window.setTimeout(end, 0)
    }
    const onTail = (event: Event) => {
      if (!gesture) return
      // 抬起之后的移动放行，画布的悬停状态照常更新
      if (gesture.released && (event.type === 'pointermove' || event.type === 'mousemove')) return
      // 右键换目标：交给那个图标自己的 contextmenu
      if (event.type === 'contextmenu' && (event.target as Element | null)?.closest('.command-pinned [data-toolbar-group]')) return end()
      consume(event)
      if (event.type === 'click' || event.type === 'contextmenu' || event.type === 'pointercancel') end()
    }
    const tailTypes = ['pointermove', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu']
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    tailTypes.forEach((type) => window.addEventListener(type, onTail, true))
    window.addEventListener('blur', end)
    return () => {
      end()
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      tailTypes.forEach((type) => window.removeEventListener(type, onTail, true))
      window.removeEventListener('blur', end)
    }
  }, [closePopups])

  useEffect(() => {
    if (!openToolbar && !openGroup && !contextMenu) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (contextMenu) {
        const trigger = pinnedRef.current?.querySelector<HTMLElement>(`[data-toolbar-trigger="${contextMenu}"]`)
        setContextMenu(null)
        trigger?.focus()
      } else if (openToolbar) {
        const trigger = openToolbar === 'overflow' ? moreTriggerRef.current
          : pinnedRef.current?.querySelector<HTMLElement>(`[data-toolbar-trigger="${openToolbar}"]`)
        setOpenToolbar(null)
        trigger?.focus()
      } else {
        setOpenGroup(null)
        setOpenSubmenu(null)
        menuTriggerRef.current?.focus()
      }
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [openGroup, openToolbar, contextMenu])

  const run = (command: Command, trigger?: HTMLButtonElement) => {
    setOpenGroup(null)
    setOpenSubmenu(null)
    setOpenToolbar(null)
    setContextMenu(null)
    onRun(command, trigger)
  }

  // 右键菜单只改布局，不执行命令；移除后的去向与 Delete 键一致
  const removeCommand = (key: string) => {
    setContextMenu(null)
    saveLayout(unpinCommand(pinnedIds, key))
    moreTriggerRef.current?.focus()
  }

  const commandButton = (command: Command, nested = false, pinId?: string) => {
    const button = <button type="button" key={command.id} data-command-id={command.id} title={reason(command)} aria-description={reason(command)} disabled={command.enabled?.() === false} className={nested ? 'menu-command nested' : 'menu-command'} onClick={(event) => {
      const trigger = event.currentTarget.closest('.toolbar-command')?.querySelector<HTMLButtonElement>(':scope > button')
      const key = trigger?.dataset.toolbarTrigger
      if (key === 'group.nmr' || key === 'group.arrange') {
        setLastTool(previous => ({ ...previous, [key]: command.id }))
      }
      run(command, trigger ?? menuTriggerRef.current ?? undefined)
    }}>
      <span className={command.id.startsWith('arrange.') ? 'context-label' : undefined}>{command.id.startsWith('arrange.') && <ShellIcon name={command.icon ?? 'not-found'} />}{command.menuTitleKey ? message(command.menuTitleKey) : command.title}</span>{command.shortcut && <kbd>{command.shortcut}</kbd>}
    </button>
    if (!pinId) return button
    return (
      <div className="more-command-row" key={command.id} draggable onDragStart={(event) => {
        event.dataTransfer.setData(dragType, pinId)
        event.dataTransfer.effectAllowed = 'move'
      }}>
        {button}
        <button type="button" className="pin-command" aria-label={`${message('shell.pinCommand')}：${command.title}`} title={message('shell.pinCommand')} onClick={() => {
          setOpenToolbar(null)
          saveLayout(pinCommand(pinnedIds, pinId))
          moreTriggerRef.current?.focus()
        }}>＋</button>
      </div>
    )
  }

  const moreCommands = () => {
    // 平铺为一层：临时收起的固定项排在最前，其后是未固定的命令，次序与完整菜单一致。
    const collapsed = groups.filter((group) => overflowIds.includes(group.id)).flatMap((group) => group.commands)
    const unpinnedGroups = availableGroups
      .filter((group) => !pinnedIds.includes(group.id))
      .flatMap((group) => group.commands)
    const unpinned = [...allCommands(), ...pluginCommands].filter((command) => !command.toolbarZone
      && !moreListExcludedCommands.has(command.id)
      && !pinnedIds.includes(command.toolbarGroup ?? command.id)
      && !providedByPanel(command))
    const commands = new Map([...collapsed, ...unpinnedGroups, ...unpinned].map((command) => [command.id, command]))
    // Only the visible inline toolbar supplies the individual formatting actions.
    if (textFormatMounted && pinnedIds.includes(TEXT_FORMAT_GROUP) && !overflowIds.includes(TEXT_FORMAT_GROUP)) {
      for (const id of commands.keys()) {
        if (id.startsWith('text.')) commands.delete(id)
      }
    }
    return commandGroups([...commands.values()], true).flatMap(([, list]) => list)
  }

  const dropCommand = (event: React.DragEvent, target?: string) => {
    const id = event.dataTransfer.getData(dragType)
    if (!id) return
    event.preventDefault()
    event.stopPropagation()
    if (availableGroups.some((group) => group.id === id)
      || [...allCommands(), ...pluginCommands].some((command) => command.id === id && !command.toolbarGroup)) {
      saveLayout(pinCommand(pinnedIds, id, target))
    }
  }

  return (
    <div className="shell-menu-row">
      <nav className="full-menu" aria-label={message('shell.menuLabel')} onPointerDownCapture={saveInlineTextSelection}>
        <button ref={menuTriggerRef} type="button" className="menu-hamburger" aria-expanded={openGroup !== null} onClick={() => setOpenGroup(openGroup ? null : menuGroups()[0]?.id ?? null)}>
          ≡ {message('shell.menu')}
        </button>
        {openGroup !== null && (
          <div className="full-menu-popup">
            <div className="menu-primary">
              {menuGroups().map((group) => (
                <button type="button" key={group.id} className={openGroup === group.id ? 'active' : ''} onClick={() => setOpenGroup(group.id)}>
                  <span>{group.title}</span><span>▸</span>
                </button>
              ))}
              {languageAvailable && (
                <button type="button" data-testid="menu-group-language" className={openGroup === 'language' ? 'active' : ''} onClick={() => setOpenGroup('language')}>
                  <span>{message('menu.language')}</span><span>▸</span>
                </button>
              )}
            </div>
            <div className="menu-command-list">
              {openGroup === 'language' ? (
                <div className="menu-submenu language-menu" role="group" aria-label={message('menu.language')}>
                  {supportedLocales.map((locale) => {
                    const active = locale === sessionLocale()
                    const preferred = locale === preferredLanguage
                    return (
                      <button
                        key={locale}
                        type="button"
                        role="menuitemradio"
                        aria-checked={preferred}
                        data-testid={`menu-language-${locale}`}
                        className="menu-command"
                        disabled={languageSaving}
                        onClick={() => void chooseLanguage(locale)}
                      >
                        <span>
                          {localeNames[locale]}
                          {active ? ` · ${message('language.current')}` : ''}
                          {!active && preferred ? ` · ${message('language.nextLaunch')}` : ''}
                        </span>
                        {preferred && <span aria-hidden>✓</span>}
                      </button>
                    )
                  })}
                  <small data-testid="menu-language-hint">{languageError || message('settings.nextStart')}</small>
                </div>
              ) : openGroup === 'menu.plugins' ? (
                <>
                  {commandButton(commandById('tools.templatePlugins'))}
                  <div className="plugin-menu-heading" id="plugin-management-title">{message('plugins.management')}</div>
                  <div className="plugin-menu-items" role="group" aria-labelledby="plugin-management-title">
                    {commandButton(commandById('plugins.officialNmr'))}
                    {installedPlugins.map(command => commandButton(command))}
                  </div>
                </>
              ) : menuGroups().filter((group) => group.id === openGroup).map((group) => (
                commandGroups(group.commands, true).map(([title, commands]) => (
                  <div key={title} className="menu-submenu">
                    {commands.length > 1 ? (
                      <>
                        <button type="button" onClick={() => setOpenSubmenu(openSubmenu === title ? null : title)}>
                          <span>{message(title, commands[0].title)}</span><span>▸</span>
                        </button>
                        {openSubmenu === title && commands.map((command) => commandButton(command, true))}
                      </>
                    ) : commandButton(commands[0])}
                  </div>
                ))
              ))}
            </div>
          </div>
        )}
      </nav>
      <nav className="command-zones" aria-label={message('shell.commands')}>
        <div ref={pinnedRef} className="command-pinned"
          onDragOver={(event) => { if (event.dataTransfer.types.includes(dragType)) event.preventDefault() }}
          onDrop={(event) => dropCommand(event)}
        >
          {groups.map((group) => {
            const first = group.commands[0]
            const key = group.id
            const primary = group.commands.find(item => item.id === (key === 'group.copy' ? 'edit.copyOffice' : lastTool[key])) ?? first
            const active = primary !== first && key !== 'group.copy'
            const hidden = overflowIds.includes(key)
            const contextMenuFor = (label: string) => contextMenu === key && !hidden ? (
              <div
                className="toolbar-dropdown toolbar-context-menu"
                role="menu"
                aria-label={label}
                data-testid="toolbar-context-menu"
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                  event.preventDefault()
                  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                  const current = items.indexOf(document.activeElement as HTMLButtonElement)
                  items[(current + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
                }}
              >
                <button type="button" role="menuitem" className="menu-command" onClick={() => removeCommand(key)}>{message('shell.removeCommand')}</button>
              </div>
            ) : null
            // F-036 特例：固定的「字体与排列」直接占用整条横框，不再是还要点开的图标。
            if (key === TEXT_FORMAT_GROUP && textFormatToolbar) {
              return (
                <div
                  className={`toolbar-command toolbar-text-format ${hidden ? 'toolbar-collapsed' : ''}`}
                  key={key}
                  data-toolbar-group={key}
                  aria-hidden={hidden || undefined}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    setOpenToolbar(null)
                    setContextMenu(key)
                  }}
                >
                  {textFormatToolbar}
                  {contextMenuFor(group.title)}
                </div>
              )
            }
            return (
              <div
                className={`toolbar-command ${hidden ? 'toolbar-collapsed' : ''}`}
                key={key}
                data-toolbar-group={key}
                aria-hidden={hidden || undefined}
                draggable={!hidden}
                onDragStart={(event) => {
                  event.dataTransfer.setData(dragType, key)
                  event.dataTransfer.effectAllowed = 'move'
                }}
                onDrop={(event) => dropCommand(event, key)}
                onContextMenu={(event) => {
                  event.preventDefault()
                  setOpenToolbar(null)
                  setContextMenu(key)
                }}
              >
                <ToolbarButton
                  expand={group.commands.length > 1 ? () => setOpenToolbar(openToolbar === key ? null : key) : undefined}
                  aria-description={group.commands.length > 1 ? primary.title + ' · ' + message('tool.longPress') : undefined}
                  data-primary-command={primary.id}
                  title={reason(first) ?? `${group.title}${active ? ' · ' + primary.title : ''}${first.shortcut ? `（${first.shortcut}）` : ''}`}
                  aria-label={`${group.title}${first.shortcut ? `（${first.shortcut}）` : ''}`}
                  aria-haspopup={group.commands.length > 1 ? 'menu' : undefined}
                  aria-expanded={group.commands.length > 1 ? openToolbar === key : undefined}
                  data-toolbar-trigger={key}
                  data-testid={commandTestIds[first.id]}
                  tabIndex={hidden ? -1 : undefined}
                  disabled={hidden || first.enabled?.() === false}
                  onKeyDown={(event) => {
                    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                      event.preventDefault()
                      saveLayout(moveCommand(pinnedIds, key, event.key === 'ArrowLeft' ? -1 : 1))
                    } else if (event.key === 'Delete') {
                      event.preventDefault()
                      saveLayout(unpinCommand(pinnedIds, key))
                      moreTriggerRef.current?.focus()
                    }
                  }}
                  onClick={event => run(primary, event.currentTarget)}
                >
                  <ShellIcon name={primary.icon ?? first.icon ?? 'not-found'} />
                  {primary.id === 'structure.nmrC13' && <small className="toolbar-nucleus" aria-hidden>¹³C</small>}
                </ToolbarButton>
                {openToolbar === key && group.commands.length > 1 && !hidden && (
                  <div className="toolbar-dropdown" role="menu">{group.commands.map((command) => commandButton(command))}</div>
                )}
                {contextMenuFor(group.title)}
              </div>
            )
          })}
        </div>
        <div className="toolbar-command command-overflow">
          <button
            ref={moreTriggerRef}
            type="button"
            title={message('shell.more')}
            aria-label={message('shell.more')}
            aria-haspopup="menu"
            aria-expanded={openToolbar === 'overflow'}
            data-toolbar-trigger="overflow"
            data-testid="mold-overflow"
            onClick={() => setOpenToolbar(openToolbar === 'overflow' ? null : 'overflow')}
          >
            <span>{message('shell.more')}</span><span className="toolbar-caret">▾</span>
          </button>
          {openToolbar === 'overflow' && (
            <div className="toolbar-dropdown more-commands" role="menu">
              <button type="button" className="restore-command-layout" onClick={() => saveLayout([...DEFAULT_COMMAND_LAYOUT])}>{message('shell.restoreLayout')}</button>
              {moreCommands().map((command) => {
                const pinId = command.toolbarGroup ?? command.id
                return commandButton(command, false, pinnedIds.includes(pinId) ? undefined : pinId)
              })}
            </div>
          )}
        </div>
      </nav>
    </div>
  )
}
