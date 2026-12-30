import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { BUILD_DIAGNOSTICS } from '../shared/buildFlags'

/** 生产构建下诊断 API 保留同名方法但稳定返回“不可用”，不暴露 IPC 通道字符串。 */
function diagnosticsUnavailable(): Promise<never> {
  return Promise.reject(new Error('诊断功能仅在诊断测试构建中可用'))
}

import type { DialogFilter as FileFilter, OpenedFile, SaveSelection } from '../../../shared/desktopContracts'
import type { UpdatePreferences, UpdateStatus } from '../../../shared/softwareUpdates'

type MenuAction = 'new' | 'open' | 'save' | 'save-as'

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, value: T) => callback(value)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

contextBridge.exposeInMainWorld('desktopApi', {
  keyPlatform: process.platform === 'linux' ? 'linux' : process.platform === 'darwin' ? 'macOS' : 'windows',
  officeAvailable: process.platform === 'win32',
  isOleWindow: process.platform === 'win32' && process.argv.includes('--moldesign-ole-window'),
  listTemplatePlugins: () => ipcRenderer.invoke('template-plugins:list'),
  installTemplatePlugin: () => ipcRenderer.invoke('template-plugins:install'),
  setTemplatePluginEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('template-plugins:set-enabled', id, enabled),
  removeTemplatePlugin: (id: string) => ipcRenderer.invoke('template-plugins:remove', id),
  openFileDialog: (filters: FileFilter[]): Promise<OpenedFile | null> =>
    ipcRenderer.invoke('dialog:open', filters),
  saveFileDialog: (defaultName: string, filters: FileFilter[]): Promise<SaveSelection | null> =>
    ipcRenderer.invoke('dialog:save', defaultName, filters),
  isWriteAuthorized: (filePath: string): Promise<boolean> => ipcRenderer.invoke('fs:can-write', filePath),
  readFile: (filePath: string): Promise<string> => ipcRenderer.invoke('fs:read', filePath),
  readBinaryFile: (filePath: string): Promise<string> => ipcRenderer.invoke('fs:read-binary', filePath),
  writeFile: (filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke('fs:write', filePath, content),
  writeBinaryFile: (filePath: string, base64Content: string): Promise<void> =>
    ipcRenderer.invoke('fs:write-binary', filePath, base64Content),
  setDirty: (dirty: boolean): Promise<void> =>
    ipcRenderer.invoke('app:set-dirty', dirty),
  notifyReady: (): Promise<void> => ipcRenderer.invoke('app:renderer-ready'),
  writeDiagnostic: BUILD_DIAGNOSTICS
    ? (message: string): Promise<void> => ipcRenderer.invoke('diagnostics:write', message)
    : async () => undefined,
  windowControl: (action: string): Promise<void> => ipcRenderer.invoke('window:control', action),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-external', url),
  propertiesWindowAvailable: process.env.MOLDESIGN_NATIVE_PROPERTIES_WINDOW !== '0',
  officialPackage: (command: import('../../../shared/officialState').Command) => ipcRenderer.invoke('nmr-result:package', command),
  temporaryNmr: (...args: Parameters<import('../../../shared/desktopContracts').TemporaryNmr>) => ipcRenderer.invoke('nmr-result:temporary', ...args),
  openNmrResultWindow: (payload: { nucleus: '1H' | '13C'; structure: string; options?: Record<string, unknown>; locale?: 'zh-CN' | 'en' }): Promise<{ windowId: number }> =>
    ipcRenderer.invoke('nmr-result:open', payload),
  openPropertiesResultWindow: (payload: { state: unknown; locale?: 'zh-CN' | 'en' }): Promise<{ windowId: number }> =>
    ipcRenderer.invoke('properties-result:open', payload),
  updatePropertiesResultWindow: (windowId: number, state: unknown): Promise<void> =>
    ipcRenderer.invoke('properties-result:update', { windowId, state }),
  closePropertiesResultWindow: (windowId: number): Promise<void> =>
    ipcRenderer.invoke('properties-result:close-window', windowId),
  onPropertiesResultClosed: (callback: (windowId: number) => void): (() => void) => {
    const listener = (_event: unknown, windowId: number) => callback(windowId)
    ipcRenderer.on('properties-result:closed', listener)
    return () => ipcRenderer.removeListener('properties-result:closed', listener)
  },
  getStylePresets: (): Promise<unknown[]> => ipcRenderer.invoke('preferences:get-presets'),
  setStylePresets: (presets: unknown[]): Promise<void> => ipcRenderer.invoke('preferences:set-presets', presets),
  getPanelPosition: (panel: string): Promise<unknown> => ipcRenderer.invoke('panels:get-position', panel),
  setPanelPosition: (panel: string, position: unknown): Promise<void> => ipcRenderer.invoke('panels:set-position', panel, position),
  getLanguage: () => ipcRenderer.invoke('preferences:get-language'),
  setLanguage: (locale: import('../../../shared/i18n').UiLocale) => ipcRenderer.invoke('preferences:set-language', locale),
  getGridEnabled: (): Promise<boolean> => ipcRenderer.invoke('grid:get'),
  setGridEnabled: (enabled: boolean): Promise<void> => ipcRenderer.invoke('grid:set', enabled),
  getUserTemplates: (): Promise<unknown[]> => ipcRenderer.invoke('templates:get'),
  saveUserTemplate: (template: unknown): Promise<unknown> => ipcRenderer.invoke('templates:save', template),
  deleteUserTemplate: (id: string): Promise<void> => ipcRenderer.invoke('templates:delete', id),
  getRecentFiles: (): Promise<string[]> => ipcRenderer.invoke('recent:list'),
  clearRecentFiles: (): Promise<void> => ipcRenderer.invoke('recent:clear'),
  getRecentTemplates: (): Promise<string[]> => ipcRenderer.invoke('preferences:get-recent-templates'),
  setRecentTemplates: (ids: string[]): Promise<void> => ipcRenderer.invoke('preferences:set-recent-templates', ids),
  getCommandLayout: (): Promise<string[]> => ipcRenderer.invoke('preferences:get-command-layout'),
  setCommandLayout: (ids: string[]): Promise<void> => ipcRenderer.invoke('preferences:set-command-layout', ids),
  copyToOffice: (payload: unknown): Promise<'ole' | 'static'> =>
    ipcRenderer.invoke('office:copy', payload),
  readKetClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read-ket'),
  clipboardFingerprint: (expectedKet?: string): Promise<string | null> => ipcRenderer.invoke('clipboard:fingerprint', expectedKet),
  readTextClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read-text'),
  writeTextClipboard: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write-text', text),
  insertOffice: (payload: unknown): Promise<void> =>
    ipcRenderer.invoke('office:insert', payload),
  inspectClipboard: BUILD_DIAGNOSTICS
    ? (): Promise<string[]> => ipcRenderer.invoke('office:inspect-clipboard')
    : diagnosticsUnavailable,
  inspectEmf: BUILD_DIAGNOSTICS
    ? (): Promise<Record<string, number>> => ipcRenderer.invoke('office:inspect-emf')
    : diagnosticsUnavailable,
  inspectOffice: BUILD_DIAGNOSTICS
    ? (host: string, documentPath: string): Promise<Record<string, unknown>> => ipcRenderer.invoke('office:inspect', host, documentPath)
    : diagnosticsUnavailable,
  officeCopyCount: BUILD_DIAGNOSTICS
    ? (): Promise<number> => ipcRenderer.invoke('diagnostics:office-copy-count')
    : diagnosticsUnavailable,
  openOleSession: (sessionId: string): Promise<string> =>
    ipcRenderer.invoke('ole:read', sessionId),
  commitOleSession: (payload: unknown): Promise<void> =>
    ipcRenderer.invoke('ole:commit', payload),
  closeOleSession: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke('ole:close', sessionId),
  onOleSession: (callback: (sessionId: string) => void): (() => void) =>
    subscribe<string>('ole:session', callback),
  onOpenWith: (callback: (filePath: string) => void): (() => void) =>
    subscribe<string>('file:open-with', callback),
  onMenuAction: (callback: (action: MenuAction) => void): (() => void) =>
    subscribe<MenuAction>('menu:action', callback),
  // 只能请求动作。地址、公钥和安装包的位置都在主进程；要确认的版本只是一个断言。
  updates: {
    getStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:status'),
    check: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:check'),
    download: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:download'),
    install: (version: string): Promise<UpdateStatus> => ipcRenderer.invoke('updates:install', version),
    cancel: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:cancel'),
    setPreferences: (preferences: UpdatePreferences): Promise<UpdateStatus> =>
      ipcRenderer.invoke('updates:preferences', preferences),
    reportDocuments: (outcome: 'not-saved'): Promise<void> => ipcRenderer.invoke('updates:documents', outcome),
    subscribe: (callback: (status: UpdateStatus) => void): (() => void) =>
      subscribe<UpdateStatus>('updates:status', callback),
  },
})
