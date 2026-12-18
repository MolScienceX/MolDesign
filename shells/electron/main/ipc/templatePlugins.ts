import { BrowserWindow, dialog } from 'electron'
import type { TemplatePlugin } from '../../../../shared/templatePlugins'
import { handle } from './handle'
import { readTemplatePlugin } from '../templatePluginPackage'

export async function registerTemplatePluginHandlers(): Promise<void> {
  const { default: Store } = await import('electron-store')
  const store = new Store<{ plugins: TemplatePlugin[] }>({
    name: 'moldesign-template-plugins',
    defaults: { plugins: [] },
  })
  const list = () => store.get('plugins')
  const write = (plugins: TemplatePlugin[]) => {
    store.set('plugins', plugins)
    return plugins
  }
  handle('template-plugins:list', list)
  handle('template-plugins:install', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('无法确定插件安装窗口')
    const picked = await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
    if (picked.canceled || !picked.filePaths[0]) return list()
    const plugin = await readTemplatePlugin(picked.filePaths[0])
    if (window.isDestroyed()) return list()
    const installed = list()
    if (installed.some((existing) => existing.id === plugin.id)) throw new Error('同标识的模板插件已安装')
    if (installed.length >= 12) throw new Error('最多安装 12 个模板插件')
    return write([...installed, plugin])
  })
  handle('template-plugins:set-enabled', (_event, id: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || typeof enabled !== 'boolean') throw new TypeError('插件状态参数无效')
    return write(list().map((plugin) => plugin.id === id ? { ...plugin, enabled } : plugin))
  })
  handle('template-plugins:remove', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new TypeError('插件标识无效')
    return write(list().filter((plugin) => plugin.id !== id))
  })
}
