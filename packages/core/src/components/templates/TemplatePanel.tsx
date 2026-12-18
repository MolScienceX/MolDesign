import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import { builtInTemplates, type TemplateRecord } from '../../../../../shared/templates'
import { templateGroupLabel } from '../../../../../shared/templateGroups'
import { pruneRecentTemplates, searchTemplates, templateDisplayName } from '../../services/template/templateSearch'
import { templateService } from '../../services/template/templateService'
import { getPlatform } from '../../platform'

const RECENT_GROUP = '最近使用'
const CUSTOM_GROUP = '我的模板'

export function TemplatePanel({ onClose, onError }: { onClose: () => void; onError: (message: string) => void }) {
  const categoryRef = useRef<HTMLElement>(null)
  const structureRef = useRef<HTMLElement>(null)
  const knownCustomCount = useRef<number | null>(null)
  const initialRecentHandled = useRef(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [categoryPosition, setCategoryPosition] = useState({ left: 0, top: 0 })
  const [structurePosition, setStructurePosition] = useState({ left: 0, top: 0 })
  const [custom, setCustom] = useState<TemplateRecord[]>([])
  const [recentIds, setRecentIds] = useState<string[]>([])
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const groups = useMemo(() => [...new Set(builtInTemplates.map((template) => template.group ?? 'Other'))], [])
  const allTemplates = useMemo(() => [...builtInTemplates, ...custom], [custom])

  const recentTemplates = useMemo(
    () => recentIds
      .map((id) => allTemplates.find((template) => template.id === id))
      .filter((template): template is TemplateRecord => template !== undefined),
    [allTemplates, recentIds],
  )

  const results = useMemo(() => (query.trim() ? searchTemplates(allTemplates, query) : []), [allTemplates, query])

  const shownTemplates = query.trim()
    ? results
    : selectedGroup === CUSTOM_GROUP
      ? custom
      : selectedGroup === RECENT_GROUP
        ? recentTemplates
        : builtInTemplates.filter((template) => template.group === selectedGroup)

  const panelOpen = query.trim().length > 0 || selectedGroup !== null

  useEffect(() => {
    setActiveIndex(0)
  }, [query, selectedGroup, shownTemplates.length])

  useEffect(() => {
    structureRef.current?.querySelector<HTMLElement>('[data-template-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  useLayoutEffect(() => {
    const anchor = document.querySelector('.left-tool-panel [data-testid="mold-template-lib"]')?.getBoundingClientRect()
    const panel = categoryRef.current?.getBoundingClientRect()
    if (!anchor || !panel) return
    setCategoryPosition({ left: Math.max(8, Math.min(anchor.right + 6, window.innerWidth - panel.width - 8)), top: Math.max(8, Math.min(anchor.top, window.innerHeight - panel.height - 8)) })
  }, [])

  useLayoutEffect(() => {
    if (!panelOpen) return
    const category = categoryRef.current?.getBoundingClientRect()
    const panel = structureRef.current?.getBoundingClientRect()
    if (!category || !panel) return
    const left = category.right + 6 + panel.width <= window.innerWidth - 8 ? category.right + 6 : Math.max(8, category.left - panel.width - 6)
    setStructurePosition({ left, top: Math.max(8, Math.min(category.top, window.innerHeight - panel.height - 8)) })
  }, [panelOpen, selectedGroup, query])

  const reloadRecent = useCallback(async (templates: TemplateRecord[]) => {
    try {
      const stored = await getPlatform().store.getRecentTemplates()
      const available = new Set([...builtInTemplates, ...templates].map((template) => template.id))
      const pruned = pruneRecentTemplates(stored, available)
      setRecentIds(pruned)
      if (!initialRecentHandled.current) {
        initialRecentHandled.current = true
        if (pruned.length > 0 && !query && selectedGroup === null) setSelectedGroup(RECENT_GROUP)
      }
    } catch {
      setRecentIds([])
    }
  }, [query, selectedGroup])

  useEffect(() => {
    const load = () => {
      if (templateService.consumeCustomSelection()) setSelectedGroup(CUSTOM_GROUP)
      void templateService.listCustom().then((records) => {
        if (knownCustomCount.current !== null && records.length > knownCustomCount.current) setSelectedGroup(CUSTOM_GROUP)
        knownCustomCount.current = records.length
        setCustom(records)
        void reloadRecent(records)
      }).catch((error: unknown) => onError(error instanceof Error ? error.message : String(error)))
    }
    const changed = () => { load(); setSelectedGroup(CUSTOM_GROUP) }
    load()
    window.addEventListener('templates-changed', changed)
    return () => window.removeEventListener('templates-changed', changed)
  }, [onError, reloadRecent])

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as Element
      if (!target.closest('.template-panel') && !target.closest('[data-testid="mold-template-lib"]')) onClose()
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [onClose])

  useEffect(() => {
    let active = true
    const load = async () => {
      for (const template of shownTemplates) {
        if (!active) return
        if (previews[template.id] !== undefined) continue
        try {
          const svg = await templateService.renderSvg(template)
          if (!active) return
          setPreviews((current) => ({ ...current, [template.id]: svg }))
        } catch {
          if (active) setPreviews((current) => ({ ...current, [template.id]: '' }))
        }
      }
    }
    void load()
    return () => { active = false }
  }, [custom, previews, selectedGroup, shownTemplates])

  const select = (template: TemplateRecord) => {
    void templateService.select(template)
      .then(async () => {
        setSelectedId(template.id)
        await reloadRecent(custom)
      })
      .catch((error: unknown) => onError(error instanceof Error ? error.message : String(error)))
  }

  const renderTemplate = (template: TemplateRecord, index: number) => {
    const displayName = templateDisplayName(template)
    return (
      <div className="template-card" key={template.id}>
        <button type="button" className={selectedId === template.id || activeIndex === index ? 'template-preview tool-active' : 'template-preview'} aria-current={activeIndex === index ? 'true' : undefined} aria-label={`${message('template.insert')} ${displayName}`} data-template-active={activeIndex === index ? 'true' : 'false'} data-template-selected={selectedId === template.id ? 'true' : undefined} data-testid={`template-select-${template.id}`} title={`${message('template.insert')} ${displayName}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => select(template)}>
          {previews[template.id] ? <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previews[template.id])}`} alt="" /> : <span className="template-placeholder" aria-hidden>◇</span>}
          <span>{displayName}</span>
          {/* 英文原名保留为次要标注：便于对照上游模板，也保持既有选择器/无障碍名称兼容 */}
          {displayName !== template.name && <small className="template-card-en">{template.name}</small>}
        </button>
        {!template.builtIn && <button type="button" className="template-delete" title={`${message('template.delete')} ${displayName}`} aria-label={`${message('template.delete')} ${displayName}`} onClick={() => void templateService.deleteCustom(template.id).then(() => { setCustom((current) => current.filter((item) => item.id !== template.id)); void reloadRecent(custom) }).catch((error: unknown) => onError(String(error)))}>×</button>}
      </div>
    )
  }

  const structureTitle = query.trim()
    ? `${message('template.searchResults')} (${results.length})`
    : selectedGroup === RECENT_GROUP
      ? message('template.recent')
      : selectedGroup === CUSTOM_GROUP
        ? message('template.custom')
        : templateGroupLabel(selectedGroup ?? undefined)

  return (
    <>
      <aside ref={categoryRef} className="template-panel template-category-panel" data-testid="template-panel" aria-label={message('template.categories')} style={categoryPosition}>
        <header><strong>{message('template.libraryTitle')}</strong><button type="button" title={message('template.collapse')} aria-label={message('template.collapse')} onClick={onClose}>×</button></header>
        <div className="template-search-row">
          <input
            type="search"
            data-testid="template-search"
            aria-label={message('template.search')}
            placeholder={message('template.searchPlaceholder')}
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                if (shownTemplates.length === 0) return
                event.preventDefault()
                setActiveIndex((current) => (current + (event.key === 'ArrowDown' ? 1 : -1) + shownTemplates.length) % shownTemplates.length)
              } else if (event.key === 'Enter' && shownTemplates.length > 0) {
                event.preventDefault()
                select(shownTemplates[Math.min(activeIndex, shownTemplates.length - 1)])
              }
            }}
          />
        </div>
        <div className="template-category-list">
          {recentTemplates.length > 0 && (
            <button type="button" className={selectedGroup === RECENT_GROUP && !query.trim() ? 'active' : ''} data-testid="template-group-recent" onClick={() => { setQuery(''); setSelectedGroup((current) => current === RECENT_GROUP ? null : RECENT_GROUP) }}><span>{message('template.recent')}</span><small>{recentTemplates.length}</small><span>▸</span></button>
          )}
          {groups.map((group) => <button type="button" key={group} className={selectedGroup === group && !query.trim() ? 'active' : ''} data-testid={`template-group-${group}`} onClick={() => { setQuery(''); setSelectedGroup((current) => current === group ? null : group) }}><span>{templateGroupLabel(group)}</span><small>{builtInTemplates.filter((template) => template.group === group).length}</small><span>▸</span></button>)}
          <button type="button" className={selectedGroup === CUSTOM_GROUP && !query.trim() ? 'active' : ''} data-testid="template-group-custom" onClick={() => { setQuery(''); setSelectedGroup((current) => current === CUSTOM_GROUP ? null : CUSTOM_GROUP) }}><span>{message('template.custom')}</span><small>{custom.length}</small><span>▸</span></button>
        </div>
      </aside>
      {panelOpen && <aside ref={structureRef} className="template-panel template-structure-panel" data-testid="template-structure-panel" aria-label={message('template.structures')} style={structurePosition}>
        <header><strong>{structureTitle}</strong><button type="button" title={message('template.closeStructures')} aria-label={message('template.closeStructures')} onClick={() => { setQuery(''); setSelectedGroup(null) }}>×</button></header>
        {query.trim() && results.length === 0
          ? <p className="template-empty">{message('template.noMatches')}</p>
          : selectedGroup === CUSTOM_GROUP && !query.trim() && custom.length === 0
            ? <p className="template-empty">{message('template.customHint')}</p>
            : selectedGroup === RECENT_GROUP && !query.trim() && recentTemplates.length === 0
              ? <p className="template-empty">{message('template.noRecent')}</p>
              : <div className="template-grid">{shownTemplates.map(renderTemplate)}</div>}
      </aside>}
    </>
  )
}
