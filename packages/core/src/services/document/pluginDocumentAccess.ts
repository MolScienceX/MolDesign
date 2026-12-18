import { isValidPluginId } from '../../../../../shared/pluginIdentity'
import { documentStore, updatePluginData } from './documentStore'
import { validatePluginData, type MoldPluginData } from './mold/pluginData'

/** The host supplies the registered owner and supported data version. This port is internal until a plugin runtime exists. */
export function openPluginDocumentAccess(owner: string, schemaVersion: number) {
  if (!isValidPluginId(owner) || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1) throw new Error('插件数据身份或版本无效')
  const { activeTabId, revision, history } = documentStore
  const existing = documentStore.pluginData.find(({ descriptor }) => descriptor.id === owner)
  return {
    read: () => existing ? structuredClone(existing) : undefined,
    write(group: MoldPluginData): void {
      if (documentStore.busy || activeTabId !== documentStore.activeTabId || revision !== documentStore.revision || history !== documentStore.history) {
        throw new Error('当前文档已改变，请重新获取插件数据')
      }
      if (group.descriptor.id !== owner || group.descriptor.schemaVersion !== schemaVersion ||
          (existing && existing.descriptor.schemaVersion !== schemaVersion)) throw new Error('插件数据归属或版本不匹配')
      validatePluginData([group])
      const others = documentStore.pluginData.filter(({ descriptor }) => descriptor.id !== owner)
      updatePluginData([...others, structuredClone(group)], `更新插件 ${owner} 的数据`)
    },
  }
}
