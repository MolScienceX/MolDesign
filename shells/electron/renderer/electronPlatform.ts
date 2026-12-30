import type { PlatformCapabilities, PlatformServices } from '../../../packages/core/src/platform/types'
import { pathDocuments } from '../../../packages/core/src/platform/documents'
import { chooseLinuxFormat, linuxSave } from './linuxSave'
import { resolveMenuAction } from '../../../shared/menuActions'

const capabilities: PlatformCapabilities = {
  fileSystem: true,
  nativeDialogs: true,
  officeStaticCopy: true,
  officeOle: true,
  recentFiles: true,
  windowControls: true,
  diagnosticIpc: false,
  // P0-03：插件/账号能力在 P0 全部关闭；未来由壳层显式打开（并配合签名/沙箱/权限）。
  pluginData: false,
  pluginCode: false,
  pluginNetwork: false,
  identity: false,
}

export function createElectronPlatform(
  officeAvailable = true,
  keyPlatform: 'windows' | 'linux' | 'macOS' = 'windows',
  pickFormat = chooseLinuxFormat,
): PlatformServices {
  const linux = keyPlatform === 'linux'
  const windows = keyPlatform === 'windows'
  const office = windows && officeAvailable
  const api = () => window.desktopApi
  const propertiesWindowAvailable = typeof window !== 'undefined' && window.desktopApi?.propertiesWindowAvailable === true
  const services: PlatformServices = {
    keyPlatform,
    updates: windows && typeof window !== 'undefined' ? window.desktopApi?.updates : undefined,
    templatePlugins: typeof window !== 'undefined' && typeof window.desktopApi?.listTemplatePlugins === 'function'
      ? {
        list: () => api().listTemplatePlugins(),
        install: () => api().installTemplatePlugin(),
        setEnabled: (id, enabled) => api().setTemplatePluginEnabled(id, enabled),
        remove: (id) => api().removeTemplatePlugin(id),
      }
      : undefined,
    capabilities: { ...capabilities, officeOle: office, officeStaticCopy: office, imageCopy: linux || undefined },
    dialogs: {
      openFileDialog: (filters) => api().openFileDialog(filters),
      saveFileDialog: (name, filters) => linux
        ? linuxSave(name, filters, api().saveFileDialog, pickFormat)
        : api().saveFileDialog(name, filters),
    },
    files: {
      isWriteAuthorized: (path) => api().isWriteAuthorized(path),
      readFile: (path) => api().readFile(path),
      readBinaryFile: (path) => api().readBinaryFile(path),
      writeFile: (path, content) => api().writeFile(path, content),
      writeBinaryFile: (path, content) => api().writeBinaryFile(path, content),
      onOpenWith: (callback) => api().onOpenWith(callback),
    },
    store: {
      getStylePresets: () => api().getStylePresets?.() ?? Promise.resolve([]),
      setStylePresets: (presets) => api().setStylePresets(presets),
      getPanelPosition: (panel) => api().getPanelPosition?.(panel) ?? Promise.resolve(null),
      setPanelPosition: (panel, position) => api().setPanelPosition(panel, position),
      getLanguage: () => api().getLanguage(),
      setLanguage: (locale) => api().setLanguage(locale),
      getGridEnabled: () => api().getGridEnabled?.() ?? Promise.resolve(false),
      setGridEnabled: async (enabled) => { await api().setGridEnabled?.(enabled) },
      getUserTemplates: () => api().getUserTemplates?.() ?? Promise.resolve([]),
      saveUserTemplate: (template) => api().saveUserTemplate(template),
      deleteUserTemplate: (id) => api().deleteUserTemplate(id),
      getRecentFiles: () => api().getRecentFiles?.() ?? Promise.resolve([]),
      clearRecentFiles: () => api().clearRecentFiles(),
      getRecentTemplates: () => api().getRecentTemplates?.() ?? Promise.resolve([]),
      setRecentTemplates: (ids) => api().setRecentTemplates?.(ids) ?? Promise.resolve(),
      getCommandLayout: () => api().getCommandLayout?.() ?? Promise.resolve([]),
      setCommandLayout: async (ids) => { await api().setCommandLayout?.(ids) },
    },
    clipboard: {
      fingerprint: office || linux ? (expectedKet) => api().clipboardFingerprint(expectedKet) : undefined,
      readKetClipboard: () => office ? api().readKetClipboard() : Promise.resolve(''),
      readTextClipboard: () => api().readTextClipboard(),
      writeTextClipboard: (text) => api().writeTextClipboard(text),
    },
    office: office ? {
      isOleWindow: typeof window !== 'undefined' && window.desktopApi?.isOleWindow === true,
      copyToOffice: (payload) => api().copyToOffice(payload),
      insertOffice: (payload) => api().insertOffice(payload),
      openOleSession: (id) => api().openOleSession(id),
      commitOleSession: (payload) => api().commitOleSession(payload),
      closeOleSession: (id) => api().closeOleSession(id),
      onOleSession: (callback) => api().onOleSession(callback),
    } : undefined,
    nmrResults: {
      temporary: (...args) => api().temporaryNmr(...args),
      open: async (payload) => { await api().openNmrResultWindow(payload) },
    },
    propertiesResults: propertiesWindowAvailable ? {
      open: async (payload) => api().openPropertiesResultWindow(payload),
      update: async (windowId, state) => { await api().updatePropertiesResultWindow(windowId, state) },
      close: async (windowId) => { await api().closePropertiesResultWindow(windowId) },
      onClosed: (listener) => api().onPropertiesResultClosed(listener),
    } : undefined,
    window: {
      setDirty: (dirty) => api().setDirty(dirty),
      notifyReady: () => api().notifyReady(),
      writeDiagnostic: (message) => api().writeDiagnostic(message),
      windowControl: (action) => api().windowControl(action),
      openExternal: (url) => api().openExternal(url),
      onMenuAction: (callback) => api().onMenuAction((actionId) => {
        const command = resolveMenuAction(actionId)
        callback(!office && command === 'edit.copyOffice' ? 'edit.copy' : command)
      }),
    },
  }
  if (linux && services.dialogs && services.files) {
    services.documents = pathDocuments({ dialogs: services.dialogs, files: services.files }, 'posix')
  }
  return services
}
