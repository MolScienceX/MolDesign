import { useState } from 'react'
import { message, sessionLocale } from '../../../../../shared/i18n'
import { allCommands } from '../../services/commands/commandRegistry'
import { defaultKeys, drawingBindings, drawingKey, drawingKeys, drawingLabel, keyName, saveDrawingKeys, type DrawingBinding } from '../../services/commands/drawingKeys'

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = (zh: string, en: string) => sessionLocale() === 'en' ? en : zh
  const [draft, setDraft] = useState(drawingKeys)
  const [scope, setScope] = useState('general')
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState('')
  const [error, setError] = useState('')
  const tabs = { general: t('常用', 'General'), canvas: t('画布工具', 'Canvas'), atom: t('原子', 'Atom'), bond: t('化学键', 'Bond') }
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase())
  const assign = (row: DrawingBinding, key: string) => {
    const conflict = key && drawingBindings.find(other => other.scope === row.scope && other.id !== row.id && draft[other.id] === key)
    if (conflict) {
      setError(keyName(key) + t(' 已分配给「', ' is bound to “') + drawingLabel(conflict) + t('」，请先清除原绑定。', '”. Clear it first.'))
      return
    }
    setDraft({ ...draft, [row.id]: key })
    setRecording('')
    setError('')
  }
  const save = () => {
    try {
      saveDrawingKeys(draft)
      onClose()
    } catch {
      setError(t('无法保存，请检查本地存储是否可用。', 'Unable to save. Check local storage.'))
    }
  }
  const commands = allCommands().filter(command => command.shortcut)
  return <div className="modal-backdrop">
    <section className="simple-dialog shortcuts-dialog" role="dialog" aria-modal="true" aria-label={message('shortcuts.title')}
      onKeyDown={event => { if (event.key === 'Escape') onClose() }}>
      <header><strong>{message('shortcuts.title')}</strong><button type="button" data-testid="close-window-button" aria-label={message('shortcuts.close')} onClick={onClose}>×</button></header>
      <div className="shortcut-nav">
        {Object.entries(tabs).map(([id, label]) => <button type="button" key={id} aria-pressed={scope === id}
          onClick={() => { setScope(id); setQuery(''); setRecording(''); setError('') }}>{label}</button>)}
        <input type="search" placeholder={t('搜索功能或按键','Find action or key')} aria-label={t('搜索快捷键','Search shortcuts')}
          value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <p className="shortcut-hint">{scope === 'general'
        ? t('选择画布工具、原子或化学键，分别设置绘图快捷键。', 'Choose Canvas, Atom or Bond to customize drawing keys.')
        : t('点击按键后输入字母或数字，可搭配 Shift 输入大写字母。按 Esc 取消录入。', 'Click a key and type a letter, Shift + letter or digit. Esc cancels recording.')}</p>
      <div className="shortcut-scroll" key={scope}>
        <table><thead><tr><th>{message('shortcuts.feature')}</th><th>{message('shortcuts.shortcut')}</th></tr></thead>
          <tbody>{scope === 'general' ? commands.map(command => {
            const keys = (command.shortcuts ?? [command.shortcut!]).join(' / ')
            return matches(command.title + ' ' + keys) && <tr key={command.id}><td>{command.title}</td><td><kbd>{keys}</kbd></td></tr>
          }) : drawingBindings.filter(row => row.scope === scope && matches(row.zh + ' ' + row.en + ' ' + keyName(draft[row.id]))).map(row =>
            <tr key={row.id}><td>{drawingLabel(row)}{row.id.endsWith('.1') ? t('（备用）',' (alternate)') : ''}</td>
              <td><input className="drawing-key" type="text" readOnly data-hotkey={row.id}
                aria-label={drawingLabel(row) + ' ' + message('shortcuts.shortcut')}
                value={recording === row.id ? t('请按键','Press a key') : keyName(draft[row.id]) || '—'}
                onFocus={() => setRecording(row.id)} onClick={() => setRecording(row.id)} onBlur={() => setRecording('')}
                onKeyDown={event => {
                  if (event.key === 'Tab') return
                  event.preventDefault()
                  event.stopPropagation()
                  if (event.repeat || event.nativeEvent.isComposing || event.key === 'Shift') return
                  if (event.key === 'Escape') { setError(''); event.currentTarget.blur(); return }
                  const key = drawingKey(event.nativeEvent)
                  if (event.key === 'Backspace' || event.key === 'Delete') assign(row, '')
                  else if (key && (key !== 'Enter' || row.scope === 'atom')) assign(row, key)
                  else setError(t('此按键不可用，请换一个。', 'Choose a different key.'))
                }} />
                <button type="button" onClick={() => assign(row, '')}>{t('清除','Clear')}</button>
                <button type="button" onClick={() => assign(row, row.key)}>{t('默认','Default')}</button>
              </td></tr>)}</tbody>
          {scope === 'general' && <tbody>{[
            [t('移动选区 10 像素','Move selection by 10 px'), 'Shift + ↑ ↓ ← →'],
            [t('旋转选区 15°','Rotate selection 15°'), 'Alt + ↑ ↓ ← →'],
            [t('插入反应箭头','Add reaction arrow'), 'Ctrl + ↑ ↓ ← →'],
            [t('打开结构透视','Open perspective'), 'Shift + Alt + ↑ ↓ ← →'],
            [t('移动到相邻原子','Move to adjacent atom'), '↑ ↓ ← →'],
            [t('从选区定位原子','Focus selected atom'), 'Enter / Tab'],
            [t('选中所在分子','Select molecule at target'), 'Space / Tab'],
          ].map(([name, key]) => matches(name + ' ' + key) && <tr key={name}><td>{name}</td><td><kbd>{key}</kbd></td></tr>)}</tbody>}
        </table>
      </div>
      {error && <div className="dialog-error shortcut-hint" role="alert">{error}</div>}
      <footer>
        <button type="button" onClick={() => { setDraft({ ...defaultKeys }); setError('') }}>{t('恢复全部默认','Reset all')}</button>
        <button type="button" onClick={onClose}>{message('shortcuts.close')}</button>
        <button type="button" className="primary" disabled={!!error} onClick={save}>{t('保存快捷键','Save shortcuts')}</button>
      </footer>
    </section>
  </div>
}
