import type { UiLocale } from '../../../../../shared/i18n'
import type { ChemicalPropertiesReason, ChemicalPropertiesState } from '../../ketcher/chemicalPropertiesRequest'
import type { CompositionReason } from '../../ketcher/isotopeComposition'
import type { DistributionError } from '../../services/check/isotopeDistribution'

interface PropertiesText {
  title: string
  basic: string
  formula: string
  exactMass: string
  molecularWeight: string
  massComposition: string
  distribution: string
  neutral: string
  chart: string
  chartDescription: string
  mass: string
  intensity: string
  peaks: string
  peak: string
  scrollChart: string
  scrollTable: string
  rounding: string
  omitted: string
  tolerance: string
  threshold: string
  distributionUnavailable: string
  blank: string
  loading: string
  idle: Record<Extract<ChemicalPropertiesState, { status: 'idle' }>['reason'], string>
  unavailable: Record<ChemicalPropertiesReason, string>
  composition: Record<CompositionReason, string>
  distributionReasons: Record<DistributionError, string>
}

export const chemicalPropertiesText: Record<UiLocale, PropertiesText> = {
  'zh-CN': {
    title: '基本属性', basic: '常用属性', formula: '化学式', exactMass: '精确质量（单同位素）',
    molecularWeight: '分子量（平均质量）', massComposition: '元素质量百分比',
    distribution: '同位素质量分布', neutral: '中性分子的质量分布，非离子 m/z；基峰相对强度为 100%。',
    chart: '中性分子同位素棒图', chartDescription: '横轴为分子同位素质量（g/mol），纵轴为基峰相对强度（%）。完整峰值见下方峰表。',
    mass: '分子同位素质量（g/mol）', intensity: '相对强度（%）', peaks: '同位素峰表', peak: '峰',
    scrollChart: '棒图，可横向滚动', scrollTable: '峰表，可滚动',
    rounding: '峰质量至少显示 6 位小数，相近峰自动增加位数。棒图使用未舍入数据，不合并相近峰；视觉重叠时请查峰表。强度最多显示 6 位小数，极小值使用科学计数法。',
    omitted: '遗漏概率', tolerance: '计算合并容差', threshold: '计算强度阈值', distributionUnavailable: '同位素分布不可用',
    blank: '尚无计算结果。', loading: '正在计算基本属性…',
    idle: { cancelled: '计算已取消。', 'source-changed': '图稿或选区已变化，请重新计算。', closed: '结果已关闭。' },
    unavailable: {
      'editor-unavailable': '编辑器暂不可用，请待图稿就绪后重新计算。',
      'empty-structure': '画布中没有可计算的分子。',
      'single-molecule-partial-selection': '请取消选区或完整选中分子后再计算',
      'molecule-selection-required': '请先完整选中一个分子后再计算。',
      'multiple-molecules-selected': '请只完整选中一个分子，不要跨选其他分子。',
      'unsupported-selection': '当前选区包含不支持的对象，请只完整选中一个分子。',
      'stale-selection': '选区已失效，请重新选择分子后计算。',
      'unsupported-composition': '当前结构的组成无法可靠确定，不能计算基本属性。',
      'invalid-structure': '无法读取有效的分子结构，请检查图稿。',
      'properties-unavailable': '暂时无法取得可靠的基本属性，请检查结构后重试。',
      'composition-unavailable': '无法可靠确定分子组成，不能显示计算结果。',
    },
    composition: {
      'invalid-ket': '结构数据无效。', 'query-features': '查询结构没有唯一确定的组成。',
      'variable-composition': '结构含可变组成。', reaction: '不支持反应结构的分布计算。',
      'unsupported-node': '结构含不支持的对象。', 'unsupported-atom': '结构含不支持的原子或标签。',
      'multiple-components': '结构包含多个不相连的分子。', 'invalid-valence': '原子价态无法确认。',
      'engine-error': '暂时无法确认组成，请检查结构后重试。',
      'composition-mismatch': '结构转换后的组成或同位素标记不一致。',
      'hydrogen-count-unresolved': '无法可靠确定氢原子数量。',
    },
    distributionReasons: {
      'empty-composition': '没有可用于计算分布的原子。', 'unknown-composition': '分子组成尚不明确。',
      'non-neutral': '目前只支持中性分子的质量分布。', 'invalid-count': '原子数量无效。',
      'missing-isotope-data': '当前离线数据缺少所需的同位素信息。',
      'invalid-isotope-data': '所需的同位素数据不可用。', 'invalid-options': '分布计算参数不可用。',
      'limit-exceeded': '该分子超出当前离线分布的计算上限。',
    },
  },
  en: {
    title: 'Basic properties', basic: 'Common properties', formula: 'Chemical formula', exactMass: 'Exact mass (monoisotopic)',
    molecularWeight: 'Molecular weight (average mass)', massComposition: 'Elemental mass percentages',
    distribution: 'Isotope mass distribution', neutral: 'Neutral-molecule mass distribution, not ion m/z; the base peak has 100% relative intensity.',
    chart: 'Neutral-molecule isotope stick chart', chartDescription: 'The horizontal axis is molecular isotope mass in g/mol; the vertical axis is intensity relative to the base peak in percent. All peak values are in the table below.',
    mass: 'Molecular isotope mass (g/mol)', intensity: 'Relative intensity (%)', peaks: 'Isotope peak table', peak: 'Peak',
    scrollChart: 'Stick chart, horizontally scrollable', scrollTable: 'Peak table, scrollable',
    rounding: 'Peak masses show at least 6 decimal places, with more for close peaks. The chart uses unrounded data without merging close peaks; consult the table for overlapping sticks. Intensities show up to 6 decimal places, with scientific notation for tiny values.',
    omitted: 'Omitted probability', tolerance: 'Calculation merge tolerance', threshold: 'Calculation intensity threshold', distributionUnavailable: 'Isotope distribution unavailable',
    blank: 'No calculation result yet.', loading: 'Calculating basic properties…',
    idle: { cancelled: 'Calculation cancelled.', 'source-changed': 'The document or selection changed. Calculate again.', closed: 'Results closed.' },
    unavailable: {
      'editor-unavailable': 'The editor is unavailable. Calculate again when the document is ready.',
      'empty-structure': 'There is no molecule to calculate on the canvas.',
      'single-molecule-partial-selection': 'Clear the selection or select the entire molecule before calculating.',
      'molecule-selection-required': 'Select one entire molecule before calculating.',
      'multiple-molecules-selected': 'Select only one entire molecule, without any part of another molecule.',
      'unsupported-selection': 'The selection contains unsupported objects. Select only one entire molecule.',
      'stale-selection': 'The selection is out of date. Select the molecule again before calculating.',
      'unsupported-composition': 'The composition cannot be determined reliably; basic properties cannot be calculated.',
      'invalid-structure': 'A valid molecular structure could not be read. Check the document.',
      'properties-unavailable': 'Reliable basic properties are unavailable. Check the structure and try again.',
      'composition-unavailable': 'The molecular composition cannot be determined reliably; results cannot be shown.',
    },
    composition: {
      'invalid-ket': 'The structure data is invalid.', 'query-features': 'A query structure has no unique composition.',
      'variable-composition': 'The structure has a variable composition.', reaction: 'Reaction structures are not supported.',
      'unsupported-node': 'The structure contains an unsupported object.', 'unsupported-atom': 'The structure contains an unsupported atom or label.',
      'multiple-components': 'The structure contains multiple disconnected molecules.', 'invalid-valence': 'Atom valence could not be confirmed.',
      'engine-error': 'The composition could not be confirmed. Check the structure and try again.',
      'composition-mismatch': 'The composition or isotope labels changed during structure conversion.',
      'hydrogen-count-unresolved': 'The hydrogen count could not be determined reliably.',
    },
    distributionReasons: {
      'empty-composition': 'There are no atoms for a distribution calculation.', 'unknown-composition': 'The molecular composition is unknown.',
      'non-neutral': 'Only neutral-molecule mass distributions are supported.', 'invalid-count': 'The atom count is invalid.',
      'missing-isotope-data': 'The offline dataset lacks the required isotope information.',
      'invalid-isotope-data': 'The required isotope data is unavailable.', 'invalid-options': 'The distribution calculation settings are unavailable.',
      'limit-exceeded': 'The molecule exceeds the current offline distribution calculation limit.',
    },
  },
}
