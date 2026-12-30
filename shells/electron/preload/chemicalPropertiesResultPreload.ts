import { contextBridge, ipcRenderer } from 'electron'
import type { ChemicalPropertiesResultWindowApi } from '../../../packages/core/src/components/dialogs/chemicalPropertiesResultWindowApi'
import type { ChemicalPropertiesState } from '../../../packages/core/src/ketcher/chemicalPropertiesRequest'

/** 基本属性只读窗专用 preload：只读初始化、接收主窗更新和控制当前窗口。 */
const api: ChemicalPropertiesResultWindowApi = {
  getInit: () => ipcRenderer.invoke('properties-result:init'),
  onState: (listener) => {
    const receive = (_event: unknown, state: ChemicalPropertiesState) => listener(state)
    ipcRenderer.on('properties-result:state', receive)
    return () => ipcRenderer.removeListener('properties-result:state', receive)
  },
  minimize: () => ipcRenderer.invoke('window:control', 'minimize'),
  maximize: () => ipcRenderer.invoke('window:control', 'maximize'),
  close: () => ipcRenderer.invoke('properties-result:close'),
}

contextBridge.exposeInMainWorld('propertiesResultApi', api)
