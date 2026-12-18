import { contextBridge, ipcRenderer } from 'electron'
import type { NmrResultWindowApi } from '../../../packages/core/src/components/nmr/nmrResultWindowApi'

/**
 * B7-09B：只读核磁结果窗专用 preload。
 * 只暴露结果视图需要的读取、复制、另存与关闭；不暴露文档打开/写入、Office、
 * 设置与更新安装通道，因此结果窗无法触发保存、退出或安装。
 */
const api: NmrResultWindowApi = {
  getInit: () => ipcRenderer.invoke('nmr-result:init'),
  copyText: (text) => ipcRenderer.invoke('nmr-result:copy-text', text),
  saveFile: (defaultName, filters) => ipcRenderer.invoke('nmr-result:save', defaultName, filters),
  writeFile: (filePath, content, encoding) => ipcRenderer.invoke('nmr-result:write', filePath, content, encoding),
  close: () => ipcRenderer.invoke('nmr-result:close'),
}

contextBridge.exposeInMainWorld('nmrResultApi', api)
