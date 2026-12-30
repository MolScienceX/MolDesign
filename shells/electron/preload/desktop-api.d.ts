import type { PanelPosition, StylePreset } from '../../../shared/preferences'
import type { UserTemplate } from '../../../shared/templates'
import type { TemplatePlugin } from '../../../shared/templatePlugins'

import type { DialogFilter as DesktopDialogFilter, OpenedFile as DesktopOpenedFile, OfficeCopyRequest, OfficeInsertRequest, SaveSelection } from '../../../shared/desktopContracts'
export type { DesktopDialogFilter, DesktopOpenedFile, OfficeCopyRequest, OfficeInsertRequest }

export interface DesktopApi {
  readonly keyPlatform: 'windows' | 'macOS' | 'linux'
  readonly officeAvailable: boolean
  readonly isOleWindow: boolean
  /** 诊断/回归可关闭原生基本属性窗，退回工作区只读对话框；生产默认开启。 */
  readonly propertiesWindowAvailable: boolean
  listTemplatePlugins(): Promise<TemplatePlugin[]>
  installTemplatePlugin(): Promise<TemplatePlugin[]>
  setTemplatePluginEnabled(id: string, enabled: boolean): Promise<TemplatePlugin[]>
  removeTemplatePlugin(id: string): Promise<TemplatePlugin[]>
  isWriteAuthorized(path: string): Promise<boolean>
  /** Win、Linux：可用；mac：未提供安装包；移动端/鸿蒙：不可用；取消时返回 null。 */
  openFileDialog(
    filters: DesktopDialogFilter[],
  ): Promise<DesktopOpenedFile | null>
  /** Win：使用原生格式保存框；mac/Linux：未提供；移动端/鸿蒙：不可用；取消时返回 null。 */
  saveFileDialog(
    defaultName: string,
    filters: DesktopDialogFilter[],
  ): Promise<SaveSelection | null>
  /** Win：可用；mac/Linux：未提供；移动端/鸿蒙：不可用；失败时抛出中文错误。 */
  readFile(path: string): Promise<string>
  /** Win：用于二进制文档；mac/Linux：未提供；移动端/鸿蒙：不可用。 */
  readBinaryFile(path: string): Promise<string>
  /** Win：原子写入；mac/Linux：未提供；移动端/鸿蒙：不可用。 */
  writeFile(path: string, content: string): Promise<void>
  /** Win：以 Base64 原子写入；mac/Linux：未提供；移动端/鸿蒙：不可用。 */
  writeBinaryFile(path: string, base64Content: string): Promise<void>
  /** Win：同步窗口脏状态；mac/Linux：未提供；移动端/鸿蒙：不可用。 */
  setDirty(dirty: boolean): Promise<void>
  /** Win：通知主进程渲染就绪；mac/Linux：未提供；移动端/鸿蒙：不可用。 */
  notifyReady(): Promise<void>
  /** 仅主进程 MOLDESIGN_DIAGNOSTICS=1 且页面开关同时开启时写入本地日志。 */
  writeDiagnostic(message: string): Promise<void>
  /** Win：控制桌面窗口；mac/Linux：未提供；移动端/鸿蒙：不可用。 */
  windowControl(action: 'minimize' | 'maximize' | 'fullscreen' | 'close'): Promise<void>
  /** Win：仅允许 https 链接，用系统默认浏览器打开（如反馈表）；其他平台不提供。 */
  openExternal(url: string): Promise<void>
  /** Win：创建独立只读核磁结果窗（B7-09B）；其他平台不提供。 */
  officialPackage: import('../../../shared/desktopContracts').OfficialPackage
  temporaryNmr: import('../../../shared/desktopContracts').TemporaryNmr
  openNmrResultWindow(payload: { nucleus: '1H' | '13C'; structure: string; options?: Record<string, unknown>; locale?: 'zh-CN' | 'en' }): Promise<{ windowId: number }>
  openPropertiesResultWindow(payload: { state: unknown; locale?: 'zh-CN' | 'en' }): Promise<{ windowId: number }>
  updatePropertiesResultWindow(windowId: number, state: unknown): Promise<void>
  closePropertiesResultWindow(windowId: number): Promise<void>
  onPropertiesResultClosed(callback: (windowId: number) => void): () => void
  /** Win：本地 electron-store；mac/Linux/移动端/鸿蒙：无云端同步或降级。 */
  getStylePresets(): Promise<StylePreset[]>
  /** Win：本地 electron-store；mac/Linux/移动端/鸿蒙：无云端同步或降级。 */
  setStylePresets(presets: StylePreset[]): Promise<void>
  /** Win：本地保存面板位置；mac/Linux/移动端/鸿蒙：未提供。 */
  getPanelPosition(panel: 'period' | 'extended'): Promise<PanelPosition | null>
  /** Win：本地保存面板位置；mac/Linux/移动端/鸿蒙：未提供。 */
  setPanelPosition(panel: 'period' | 'extended', position: PanelPosition): Promise<void>
  /** Win：本地保存网格偏好；mac/Linux/移动端/鸿蒙：未提供。 */
  getLanguage(): Promise<import('../../../shared/i18n').LanguagePreference>
  setLanguage(locale: import('../../../shared/i18n').UiLocale): Promise<void>
  getGridEnabled(): Promise<boolean>
  /** Win：本地保存网格偏好；mac/Linux/移动端/鸿蒙：未提供。 */
  setGridEnabled(enabled: boolean): Promise<void>
  /** Win：本地模板库；mac/Linux/移动端/鸿蒙：无云端同步或降级。 */
  getUserTemplates(): Promise<UserTemplate[]>
  /** Win：保存选区片段；mac/Linux/移动端/鸿蒙：未提供。 */
  saveUserTemplate(template: Pick<UserTemplate, 'name' | 'content'>): Promise<UserTemplate>
  /** Win：删除本地模板；mac/Linux/移动端/鸿蒙：未提供。 */
  deleteUserTemplate(id: string): Promise<void>
  /** Win：本地最近文件；mac/Linux/移动端/鸿蒙：未提供。 */
  getRecentFiles(): Promise<string[]>
  /** Win：清空本地最近文件；mac/Linux/移动端/鸿蒙：未提供。 */
  clearRecentFiles(): Promise<void>
  /** Win：最近使用的模板 id（最多 8 个）；mac/Linux/移动端/鸿蒙：未提供。 */
  getRecentTemplates(): Promise<string[]>
  /** Win：保存最近使用的模板 id；mac/Linux/移动端/鸿蒙：未提供。 */
  setRecentTemplates(ids: string[]): Promise<void>
  getCommandLayout?(): Promise<string[]>
  setCommandLayout?(ids: string[]): Promise<void>
  /** Win：OLE/EMF；mac/Linux/移动端/鸿蒙：不可用并给出友好错误；OLE 失败时 Windows 降级静态 EMF。 */
  copyToOffice(payload: OfficeCopyRequest): Promise<'ole' | 'static'>
  /** Win：读取私有化学剪贴板；mac/Linux/移动端/鸿蒙：友好报错，无数据时 Windows 返回空字符串。 */
  readKetClipboard(): Promise<string>
  clipboardFingerprint(expectedKet?: string): Promise<string | null>
  /** Win：读取系统文本；mac/Linux/移动端/鸿蒙：未提供桌面实现。 */
  readTextClipboard(): Promise<string>
  /** Win：写入纯文本并清除旧化学私有格式；mac/Linux/移动端/鸿蒙：未提供桌面实现。 */
  writeTextClipboard(text: string): Promise<void>
  /** Win：调用系统粘贴；mac/Linux/移动端/鸿蒙：未提供桌面实现。 */
  /** Win：旧版 Office Package；mac/Linux/移动端/鸿蒙：友好报错；不用于 OLE Web。 */
  insertOffice(payload: OfficeInsertRequest): Promise<void>
  /** Win：检查 Office 剪贴板；mac/Linux/移动端/鸿蒙：友好报错。 */
  inspectClipboard(): Promise<string[]>
  /** Win：检查 EMF 矢量记录；mac/Linux/移动端/鸿蒙：友好报错。 */
  inspectEmf(): Promise<Record<string, number>>
  /** Win：检查 Word/PPT COM 文档；mac/Linux/移动端/鸿蒙：友好报错。 */
  inspectOffice(
    host: 'word' | 'powerpoint',
    documentPath: string,
  ): Promise<Record<string, unknown>>
  /** 诊断：OLE/静态剪贴板管线被触发的次数（仅开发版或显式诊断开关）；用于验证一次 Ctrl+C 只复制一次。 */
  officeCopyCount?(): Promise<number>
  /** Win：打开 OLE 会话；mac/Linux/移动端/鸿蒙：友好报错。 */
  openOleSession(sessionId: string): Promise<string>
  /** Win：提交 OLE 容器；mac/Linux/移动端/鸿蒙：友好报错；容器关闭时不覆盖旧内容。 */
  commitOleSession(payload: { sessionId: string; ket: string; svg: string }): Promise<void>
  /** Win：关闭 OLE 会话；mac/Linux/移动端/鸿蒙：友好报错。 */
  closeOleSession(sessionId: string): Promise<void>
  /** Win：监听 OLE 会话；mac/Linux/移动端/鸿蒙：未提供；返回取消订阅函数。 */
  onOleSession(callback: (sessionId: string) => void): () => void
  /** Win：监听第二实例打开文件；mac/Linux/移动端/鸿蒙：未提供；返回取消订阅函数。 */
  onOpenWith(callback: (path: string) => void): () => void
  /** Win：监听桌面菜单命令；mac/Linux/移动端/鸿蒙：未提供；返回取消订阅函数。 */
  onMenuAction(callback: (actionId: string) => void): () => void
  /** Win：软件更新；mac/Linux/移动端/鸿蒙：不可用，状态为 unavailable。只能请求动作，不能指定安装目标。 */
  readonly updates: import('../../../shared/softwareUpdates').UpdateServices
}

declare global {
  interface Window {
    desktopApi: DesktopApi
  }
}

export {}
