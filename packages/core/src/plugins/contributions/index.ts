import type { PluginContribution, PluginManifest } from '../../../../plugin-sdk/src/manifest'
import type { NormalizedPermissions } from '../permissions'

/**
 * P0-03：贡献点只建立只读索引，不挂载 UI、不执行命令。
 * P1（数据插件）才把模板贡献点接入模板库；P6 才评估声明式 UI。
 */
export interface IndexedContribution {
  pluginId: string
  contribution: PluginContribution
}

export interface ContributionIndex {
  all(): readonly IndexedContribution[]
  forPlugin(pluginId: string): readonly PluginContribution[]
  templates(): readonly IndexedContribution[]
  views3d(): readonly IndexedContribution[]
  geometryExporters(): readonly IndexedContribution[]
}

export function buildContributionIndex(
  entries: Array<{ manifest: PluginManifest; permissions: NormalizedPermissions }>,
): ContributionIndex {
  const indexed: IndexedContribution[] = []
  for (const { manifest } of entries) {
    for (const contribution of manifest.contributions ?? []) {
      indexed.push({ pluginId: manifest.id, contribution })
    }
  }
  return {
    all: () => indexed,
    forPlugin: (pluginId) => indexed.filter((item) => item.pluginId === pluginId).map((item) => item.contribution),
    templates: () => indexed.filter((item) => item.contribution.type === 'template'),
    views3d: () => indexed.filter((item) => item.contribution.type === 'view3d'),
    geometryExporters: () => indexed.filter((item) => item.contribution.type === 'geometry-exporter'),
  }
}
