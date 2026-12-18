import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { message, sessionLocale } from '../../../../../shared/i18n'
import type { ChemicalPropertiesState } from '../../ketcher/chemicalPropertiesRequest'
import { ChemicalPropertiesResult } from './ChemicalPropertiesResult'
import './MoleculePropertiesDialog.css'
import { documentService } from '../../services/document/documentService'
import { cloneColorOverrides } from '../../services/document/documentPresentation'
import { editorService } from '../../ketcher/editorService'
import { allCommands } from '../../services/commands/commandRegistry'
import { ColorPicker } from '../canvas/ColorPicker'

export function ImportDialog({ onClose, onImport, getTabEpoch }: { onClose: () => void; onImport: (ket: string) => void; getTabEpoch: () => number }) {
  const [format, setFormat] = useState<'SMILES' | 'InChI'>('SMILES')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const cancelled = useRef(false)
  const requestId = useRef(0)

  useEffect(() => () => { cancelled.current = true }, [])

  const cancel = () => {
    cancelled.current = true
    onClose()
  }

  const importStructure = async () => {
    if (!value.trim()) {
      setError('请输入结构文本。')
      return
    }
    const id = ++requestId.current
    const epoch = getTabEpoch()
    const tabId = documentService.getState().activeTabId
    try {
      const ket = await editorService.convertDocument(value.trim())
      if (cancelled.current || id !== requestId.current) return
      if (getTabEpoch() !== epoch || documentService.getState().activeTabId !== tabId) return
      onImport(ket)
      onClose()
    } catch {
      if (cancelled.current || id !== requestId.current || getTabEpoch() !== epoch) return
      setError(`无法按 ${format} 解析输入内容，请检查结构文本。`)
    }
  }

  return (
    <div className="modal-backdrop import-backdrop">
      <div className="import-shield" aria-hidden />
      <section className="simple-dialog" role="dialog" aria-modal="true" aria-label="转化结构">
        <header><strong>转化结构</strong><button type="button" data-testid="close-window-button" onClick={cancel}>×</button></header>
        <label>输入格式<select value={format} onChange={(event) => setFormat(event.target.value as 'SMILES' | 'InChI')}><option>SMILES</option><option>InChI</option></select></label>
        <textarea aria-label="结构文本" rows={6} value={value} onChange={(event) => setValue(event.target.value)} placeholder={format === 'SMILES' ? '例如：CCO' : '例如：InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3'} />
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <footer><button type="button" onClick={cancel}>取消</button><button type="button" className="primary" onClick={() => void importStructure()}>导入</button></footer>
      </section>
    </div>
  )
}

export function ColorDialog({ onClose }: { onClose: () => void }) {
  // 打开时锁定目标图稿与选区：之后点画布上的其它对象只改变编辑器选区，不改变试色目标。
  const locked = useRef<{
    tabId: string | null
    selection: ReturnType<typeof editorService.selection>
    ring: ReturnType<typeof editorService.ringSelection>
    overrides: ReturnType<typeof documentService.getColorOverrides>
    highlights: ReturnType<typeof editorService.getHighlights>
  } | null>(null)
  if (!locked.current) {
    let ring: ReturnType<typeof editorService.ringSelection> = {}
    try {
      ring = editorService.ringSelection()
    } catch {
      ring = {}
    }
    locked.current = {
      tabId: documentService.getState().activeTabId,
      selection: editorService.selection(),
      ring,
      overrides: documentService.getColorOverrides(),
      highlights: editorService.getHighlights(),
    }
  }
  const target = locked.current
  const [tab, setTab] = useState<'color' | 'highlight' | 'ring'>('color')
  const [color, setColor] = useState('#E2001A')
  const [highlight, setHighlight] = useState('#FFCDD2')
  const [error, setError] = useState('')

  const sameTab = () => documentService.getState().activeTabId === target.tabId
  const previewActive = useRef(false)

  // Another dialog can replace this panel without invoking its close handlers.
  // During a tab switch the new editor must never receive the previous tab's styles.
  useLayoutEffect(() => () => {
    if (!previewActive.current || documentService.getState().activeTabId !== target.tabId) return
    editorService.applyColorOverrides(target.overrides)
    editorService.setHighlights(target.highlights)
  }, [target])

  const restorePreview = () => {
    previewActive.current = false
    if (!sameTab()) return
    editorService.applyColorOverrides(target.overrides)
    editorService.setHighlights(target.highlights)
  }

  const previewColor = (next: string) => {
    setColor(next)
    setError('')
    if (!sameTab()) return
    previewActive.current = true
    const overrides = cloneColorOverrides(target.overrides)
    for (const atom of target.selection.atoms ?? []) overrides.atoms[atom] = next
    for (const bond of target.selection.bonds ?? []) overrides.bonds[bond] = next
    editorService.applyColorOverrides(overrides)
  }

  const previewHighlight = (next: string) => {
    setHighlight(next)
    setError('')
    if (!sameTab()) return
    previewActive.current = true
    editorService.setHighlights(target.highlights)
    try {
      if (tab === 'ring') editorService.fillRing(target.ring, next)
      else editorService.setHighlight(target.selection, next)
    } catch {
      setError('请先选择一个环上的原子，再填充环。')
    }
  }

  const switchTab = (next: 'color' | 'highlight' | 'ring') => {
    restorePreview()
    setError('')
    setTab(next)
  }

  const hasTarget = tab === 'ring'
    ? (target.ring.atoms?.length ?? 0) >= 3
    : (target.selection.atoms?.length ?? 0) + (target.selection.bonds?.length ?? 0) > 0

  const apply = () => {
    if (documentService.getState().activeTabId !== target.tabId) {
      restorePreview()
      setError('图稿已切换，本次试色已取消。')
      return
    }
    if (!hasTarget) {
      setError(tab === 'ring' ? '请先选择一个环上的原子，再填充环。' : '请先选择要改色的原子或键。')
      return
    }
    // 先撤掉预览，再走会写入历史/保存点的应用路径，撤销才能回到打开面板前的状态。
    restorePreview()
    if (tab === 'color') {
      const overrides = cloneColorOverrides(target.overrides)
      for (const atom of target.selection.atoms ?? []) overrides.atoms[atom] = color
      for (const bond of target.selection.bonds ?? []) overrides.bonds[bond] = color
      documentService.setColorOverrides(overrides)
    } else if (tab === 'ring') {
      documentService.fillRing(target.ring, highlight)
    } else {
      documentService.setHighlight(target.selection, highlight)
    }
    onClose()
  }

  const cancel = () => {
    restorePreview()
    onClose()
  }

  useEffect(() => {
    const keyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      restorePreview()
      onClose()
    }
    document.addEventListener('keydown', keyDown, true)
    return () => document.removeEventListener('keydown', keyDown, true)
  })

  return (
    <section className="color-panel" role="dialog" aria-modal="false" aria-label="颜色" data-testid="color-dialog">
      <header><strong>颜色</strong><button type="button" data-testid="close-window-button" aria-label="关闭" onClick={cancel}>×</button></header>
      <p className="color-panel-hint" data-testid="color-target-hint">已锁定打开时的选区；点其它对象不会转移试色。</p>
      <nav className="dialog-tabs">
        <button type="button" className={tab === 'color' ? 'active' : ''} onClick={() => switchTab('color')}>本体颜色</button>
        <button type="button" className={tab === 'highlight' ? 'active' : ''} onClick={() => switchTab('highlight')}>区域高亮</button>
        <button type="button" className={tab === 'ring' ? 'active' : ''} onClick={() => switchTab('ring')}>填充环</button>
      </nav>
      {tab === 'color' ? (
        <>
          <ColorPicker value={color} onChange={previewColor} />
          <p>分别设置原子字体和键线条颜色，所有选择都会保留并导出。换色只预览，应用后才写入图稿。</p>
        </>
      ) : (
        <>
          <ColorPicker value={highlight} onChange={previewHighlight} />
          <p>{tab === 'ring' ? '请先选择一个环上的原子，将在环内部填充所选颜色。' : '为选中的原子或键添加区域高亮；主动设置的高亮会随文档和 Office 导出。'}</p>
        </>
      )}
      {error && <p className="dialog-error" role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={cancel}>取消</button>
        <button type="button" className="primary" data-testid="apply-color" disabled={!hasTarget} onClick={apply}>应用颜色</button>
      </footer>
    </section>
  )
}

export function SearchDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop">
      <section className="simple-dialog" role="dialog" aria-modal="true" aria-label="搜索">
        <header><strong>搜索</strong><button type="button" data-testid="close-window-button" aria-label="关闭" onClick={onClose}>×</button></header>
        <p>搜索功能敬请期待。</p>
        <footer><button type="button" className="primary" onClick={onClose}>知道了</button></footer>
      </section>
    </div>
  )
}

export function MoleculePropertiesDialog({ state, onClose }: { state: ChemicalPropertiesState | null; onClose: () => void }) {
  const dialog = useRef<HTMLElement>(null)
  const title = message('structure.compute')
  const close = message('shell.close')
  useLayoutEffect(() => {
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.querySelector('button')?.focus()
  }, [state?.status])

  const keepFocus = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'Tab') {
      const targets = event.currentTarget.querySelectorAll<HTMLElement>('button, [tabindex="0"]')
      const first = targets[0]
      const last = targets[targets.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
  }

  return (
    <div className="modal-backdrop">
      <section ref={dialog} className="simple-dialog chemical-properties-dialog" role="dialog" aria-modal="true" aria-label={title} onKeyDown={keepFocus}>
        <header><strong>{title}</strong><button type="button" data-testid="close-window-button" aria-label={close} onClick={onClose}>×</button></header>
        <div className="chemical-properties-dialog__body" tabIndex={-1}>
          <ChemicalPropertiesResult state={state} locale={sessionLocale()} />
        </div>
        <footer><button type="button" className="primary" onClick={onClose}>{close}</button></footer>
      </section>
    </div>
  )
}

const checkTypeLabels: Record<string, string> = {
  valence: '价态',
  radicals: '自由基',
  pseudoatoms: '伪原子',
  stereo: '立体化学',
  query: '查询结构',
  overlapping_atoms: '重叠原子',
  overlapping_bonds: '重叠化学键',
  rgroups: 'R 基团',
  chiral: '手性',
  '3d': '三维坐标',
  chiral_flag: '手性标志',
}

export function StructureCheckDialog({ results, onClose }: { results: Record<string, string>; onClose: () => void }) {
  const entries = Object.entries(results).filter(([, message]) => message)
  return (
    <div className="modal-backdrop">
      <section className="simple-dialog" role="dialog" aria-modal="true" aria-label="结构检查">
        <header><strong>结构检查</strong><button type="button" data-testid="close-window-button" aria-label="关闭" onClick={onClose}>×</button></header>
        {entries.length === 0 ? (
          <p>未发现当前检查项目中的结构异常。</p>
        ) : (
          <ul className="structure-check-results">
            {entries.map(([type, message]) => <li key={type}><strong>{checkTypeLabels[type] ?? type}</strong><span>{message}</span></li>)}
          </ul>
        )}
        <footer><button type="button" className="primary" onClick={onClose}>关闭</button></footer>
      </section>
    </div>
  )
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const commands = allCommands().filter((command) => command.shortcut)
  const shortcutText = (command: (typeof commands)[number]) => (command.shortcuts ?? [command.shortcut!]).join(' / ')
  return (
    <div className="modal-backdrop">
      <section className="simple-dialog shortcuts-dialog" role="dialog" aria-modal="true" aria-label={message('shortcuts.title')}>
        <header><strong>{message('shortcuts.title')}</strong><button type="button" data-testid="close-window-button" aria-label={message('shortcuts.close')} onClick={onClose}>×</button></header>
        <table><thead><tr><th>{message('shortcuts.feature')}</th><th>{message('shortcuts.shortcut')}</th></tr></thead><tbody>{commands.map((command) => <tr key={command.id}><td>{command.title}</td><td><kbd>{shortcutText(command)}</kbd></td></tr>)}</tbody></table>
        <footer><button type="button" className="primary" onClick={onClose}>{message('shortcuts.close')}</button></footer>
      </section>
    </div>
  )
}
