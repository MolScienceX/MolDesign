/**
 * moldesign-nmr-hose —— 类型定义
 *
 * 本模块为 MolDesign 提供纯本地、基于 HOSE 查表的 1H / 13C NMR 化学位移预测。
 * 所有跨模块传递的数据结构集中在本文件中定义。
 */

/** 目标核种 */
export type Nucleus = '1H' | '13C';

/**
 * 预测精度等级（语义与 ChemDraw 类似，供 UI 着色）：
 *  - 1 = 高可信（绿色）：深层 HOSE 球匹配，且样本量与离散度达标
 *  - 2 = 中可信（黄色）：中层匹配或样本量偏小
 *  - 3 = 低可信（红色）：浅层兜底 / 单样本 / 活泼氢 / 无命中回落
 */
export type AccuracyTier = 1 | 2 | 3;

/** 精度等级的推荐显示颜色（UI 可直接使用，也允许主题覆盖） */
export const TIER_COLORS: Record<AccuracyTier, string> = {
  1: '#2e7d32', // 绿
  2: '#f9a825', // 黄
  3: '#c62828', // 红
};

/** 数据库中单条 HOSE 统计记录 */
export interface HoseStat {
  median: number;
  mean?: number;
  std: number;
  min: number;
  max: number;
  /** 命中该 HOSE 码的实验样本数（number of chemical shifts） */
  ncs: number;
}

/** HOSE 数据库：数组下标 0..4 分别对应 1..5 层球 */
export type HoseDatabase = Array<Record<string, HoseStat>>;

/** 单个信号（一组化学等价原子的预测结果） */
export interface NmrSignal {
  /** 信号唯一 id（同一预测结果内稳定，可用于峰↔原子联动高亮） */
  id: string;
  /** 化学位移 ppm；null 表示任何层都未命中（UI 建议显示 "—" 并标红） */
  delta: number | null;
  /** 精度等级 */
  tier: AccuracyTier;
  /** 命中的 HOSE 球层数（1–5，越大越精确；0 = 完全未命中） */
  sphere: number;
  /** 底层统计（无命中时为 null） */
  stat: HoseStat | null;
  /**
   * 该信号对应的原子序号（0-based）。
   * 序号以返回值 displayMolfile 中的原子顺序为准，UI 无需自行做氢增删的序号映射。
   */
  atomIndices: number[];
  /** 信号积分（= 等价原子个数） */
  integral: number;
  /** 是否活泼氢（连在 O/N/S/Se/卤素上的 H）。活泼氢恒为 tier 3。仅 1H 预测出现 */
  labile?: boolean;
  /** 1H 预测时：该氢所连的重原子序号（0-based，便于 UI 把标注放在重原子附近） */
  attachedTo?: number;
}

/** 一次预测的完整结果（provider 之间统一的数据契约） */
export interface NmrPrediction {
  nucleus: Nucleus;
  /** 用于 UI 展示的 molfile（V2000）。1H 已显式加氢；13C 为去氢的重原子骨架 */
  displayMolfile: string;
  /** 按 delta 排序的信号列表 */
  signals: NmrSignal[];
  /** 引擎与数据版本信息，供"关于"页或调试使用 */
  meta: {
    engine: string;       // 'hose-local' | 远程服务名等
    engineVersion: string;
    dbVersion: string;
    predictedAt: string;  // ISO 时间
  };
}

/** 预测器统一输入 */
export interface PredictorInput {
  /** molfile（V2000/V3000）或 SMILES 字符串 */
  structure: string;
  nucleus: Nucleus;
}

/**
 * 预测器 Provider 接口 —— 本地 HOSE 与未来的联网服务共用此契约。
 * 新增联网引擎时实现该接口并注册进 NmrPredictor 即可，上层 UI 无需改动。
 */
export interface NmrPredictorProvider {
  readonly id: string;
  readonly kind: 'local' | 'remote';
  /** 当前是否可用（本地引擎通常恒 true；远程引擎可做连通性检查） */
  isAvailable(): boolean | Promise<boolean>;
  predict(input: PredictorInput): Promise<NmrPrediction>;
}
