/**
 * 模板分组中文名：面板与搜索共用，避免两处各写一份导致搜索拿不到组中文名。
 */
import { message, sessionLocale } from './i18n'

export const templateGroupNamesZh: Record<string, string> = {
  'Laboratory Solvents': '实验溶剂',
  'Organic Building Blocks': '有机砌块',
  'Ligands and Bases': '配体与碱',
  'Medicinal Chemistry': '药物分子',
  'Cellular Metabolites': '代谢物',
  'Neurotransmitters': '神经递质及相关分子',
  'Polymer Monomers': '聚合物单体',
  'Scaffolds': '稠合与螺环骨架',
  'Plant Compounds': '天然芳香化合物',
  'Linkers and Protecting Reagents': '连接与保护试剂',
  Rings: '环烷烃',
  Aromatics: '芳香族',
  Bicycles: '双环化合物',
  'Heterocyclic Rings': '杂环化合物',
  'Crown Ethers': '冠醚',
  'Bridged Polycyclics': '桥联多环',
  'L-Amino Acids': 'L-氨基酸',
  'D-Amino Acids': 'D-氨基酸',
  Sugars: '糖类',
  'alpha-D-Sugars': 'α-D-糖类',
  'beta-D-Sugars': 'β-D-糖类',
  'D-Sugars': 'D-糖类',
  Nucleobases: '核酸碱基',
  '3D Templates': '三维模板',
  'Functional Groups': '基团',
}

export function templateGroupLabel(group: string | undefined): string {
  if (!group) return message('template.other')
  if (sessionLocale() === 'en') return group
  return templateGroupNamesZh[group] ?? group
}

/** 显示名与搜索别名分离：组 ID、英文组名和中文组名都可检索。 */
export function templateGroupSearchNames(group: string | undefined): string[] {
  if (!group) return []
  const zh = templateGroupNamesZh[group]
  return zh && zh !== group ? [group, zh] : [group]
}
