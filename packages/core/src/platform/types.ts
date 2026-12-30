import type { PanelPosition, StylePreset } from '../../../../shared/preferences'
import type { UserTemplate } from '../../../../shared/templates'
import type { TemplatePluginServices } from '../../../../shared/templatePlugins'
import type { UpdateServices } from '../../../../shared/softwareUpdates'

import type { DialogFilter, OpenedFile, SaveSelection, OfficeCopyRequest, OfficeInsertRequest } from '../../../../shared/desktopContracts'
export type { DialogFilter, OpenedFile, SaveSelection, OfficeCopyRequest, OfficeInsertRequest } from '../../../../shared/desktopContracts'

export interface PlatformCapabilities {
  fileSystem: boolean
  nativeDialogs: boolean
  officeStaticCopy: boolean
  imageCopy?: boolean
  officeOle: boolean
  recentFiles: boolean
  windowControls: boolean
  diagnosticIpc: boolean
  /** P0-03：插件能力默认全部缺省 false；只有未来显式提供的壳层才为 true。 */
  pluginData?: boolean
  pluginCode?: boolean
  pluginNetwork?: boolean
  identity?: boolean
}

/** P5 才实现；P0 只保留端口，不添加登录 UI、不返回令牌。 */
export type IdentityStatus = 'signed-out' | 'signing-in' | 'signed-in' | 'expired' | 'offline'

export interface IdentityServices {
  status(): IdentityStatus
  /** 可选订阅：账号状态变化通知插件管理界面，不进入文档 store。 */
  onStatusChange?(listener: (status: IdentityStatus) => void): () => void
}

export interface DialogServices {
  openFileDialog(filters: DialogFilter[]): Promise<OpenedFile | null>
  saveFileDialog(defaultName: string, filters: DialogFilter[]): Promise<SaveSelection | null>
}

export interface FileServices {
  isWriteAuthorized?(path: string): Promise<boolean>
  readFile(path: string): Promise<string>
  readBinaryFile(path: string): Promise<string>
  writeFile(path: string, content: string): Promise<void>
  writeBinaryFile(path: string, base64Content: string): Promise<void>
  onOpenWith(callback: (path: string) => void): () => void
}

export interface StoreServices {
  getLanguage?(): Promise<import('../../../../shared/i18n').LanguagePreference>
  setLanguage?(locale: import('../../../../shared/i18n').UiLocale): Promise<void>
  getStylePresets(): Promise<StylePreset[]>
  setStylePresets(presets: StylePreset[]): Promise<void>
  getPanelPosition(panel: 'period' | 'extended'): Promise<PanelPosition | null>
  setPanelPosition(panel: 'period' | 'extended', position: PanelPosition): Promise<void>
  getGridEnabled(): Promise<boolean>
  setGridEnabled(enabled: boolean): Promise<void>
  getUserTemplates(): Promise<UserTemplate[]>
  saveUserTemplate(template: Pick<UserTemplate, 'name' | 'content'>): Promise<UserTemplate>
  deleteUserTemplate(id: string): Promise<void>
  getRecentFiles(): Promise<string[]>
  clearRecentFiles(): Promise<void>
  getRecentTemplates(): Promise<string[]>
  setRecentTemplates(ids: string[]): Promise<void>
  getCommandLayout?(): Promise<string[]>
  setCommandLayout?(ids: string[]): Promise<void>
}

export interface ClipboardServices {
  fingerprint?(expectedKet?: string): Promise<string | null>
  readKetClipboard(): Promise<string>
  readTextClipboard(): Promise<string>
  writeTextClipboard(text: string): Promise<void>
}

export interface OfficeServices {
  readonly isOleWindow?: boolean
  copyToOffice(payload: OfficeCopyRequest): Promise<'ole' | 'static'>
  insertOffice(payload: OfficeInsertRequest): Promise<void>
  openOleSession(sessionId: string): Promise<string>
  commitOleSession(payload: { sessionId: string; ket: string; svg: string }): Promise<void>
  closeOleSession(sessionId: string): Promise<void>
  onOleSession(callback: (sessionId: string) => void): () => void
}

export interface WindowServices {
  setDirty(dirty: boolean): Promise<void>
  notifyReady(): Promise<void>
  writeDiagnostic(message: string): Promise<void>
  windowControl(action: 'minimize' | 'maximize' | 'fullscreen' | 'close'): Promise<void>
  /** 用系统浏览器打开外部链接（如反馈表）；Web 壳用新标签页。 */
  openExternal?(url: string): Promise<void>
  onMenuAction(callback: (actionId: string) => void): () => void
}

/** B7-09B：桌面壳的独立只读结果窗；Web 不提供，继续使用工作区内视图。 */
export interface NmrResultWindowsService {
  temporary: import('../../../../shared/desktopContracts').TemporaryNmr
  open(payload: { nucleus: '1H' | '13C'; structure: string; options?: Record<string, unknown>; locale?: 'zh-CN' | 'en' }): Promise<void>
}

export interface PropertiesResultWindowsService {
  open(payload: { state: import('../ketcher/chemicalPropertiesRequest').ChemicalPropertiesState | null; locale?: 'zh-CN' | 'en' }): Promise<{ windowId: number }>
  update(windowId: number, state: import('../ketcher/chemicalPropertiesRequest').ChemicalPropertiesState): Promise<void>
  close(windowId: number): Promise<void>
  onClosed(listener: (windowId: number) => void): () => void
}

export interface PlatformServices {
  readonly keyPlatform?: import('../../../../shared/keymap').KeyPlatform
  updates?: UpdateServices
  templatePlugins?: TemplatePluginServices
  nmrResults?: NmrResultWindowsService
  propertiesResults?: PropertiesResultWindowsService
  documents?: import('./documents').DocumentFiles
  /** A mobile shell awaits the checkpoint before suspension, subject to its system deadline. */
  lifecycle?: {
    onSuspend(checkpoint: () => Promise<void>): () => void
    onResume(listener: () => void): () => void
  }
  capabilities: PlatformCapabilities
  dialogs?: DialogServices
  files?: FileServices
  store: StoreServices
  clipboard: ClipboardServices
  office?: OfficeServices
  window: WindowServices
  /** P0-03：可选账号端口；P0 无实现、无登录入口，P5 才接入。 */
  identity?: IdentityServices
}
