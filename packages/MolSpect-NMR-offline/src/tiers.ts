/**
 * tiers.ts —— 三级精度判定
 *
 * 判定依据三个信号质量因子：
 *   sphere : 命中的 HOSE 球层数（越深代表化学环境匹配越充分）
 *   ncs    : 数据库中该 HOSE 码的实验样本数
 *   std    : 样本化学位移标准差（反映该环境类别的天然离散度）
 *
 * 阈值按核种分别设定（1H 与 13C 的 ppm 尺度相差约 20 倍），
 * 全部阈值可通过 TierRules 覆盖，便于后续根据用户反馈调整。
 */

import type { AccuracyTier, HoseStat, Nucleus } from './types';

export interface TierThresholds {
  /** tier 1：最小球层 / 最小样本数 / 最大标准差 */
  green: { minSphere: number; minNcs: number; maxStd: number };
  /** tier 2：最小球层 / 最小样本数 / 最大标准差 */
  yellow: { minSphere: number; minNcs: number; maxStd: number };
}

export const DEFAULT_TIER_THRESHOLDS: Record<Nucleus, TierThresholds> = {
  '1H': {
    green: { minSphere: 4, minNcs: 3, maxStd: 0.5 },
    yellow: { minSphere: 3, minNcs: 2, maxStd: 1.0 },
  },
  '13C': {
    green: { minSphere: 4, minNcs: 5, maxStd: 3 },
    yellow: { minSphere: 3, minNcs: 2, maxStd: 6 },
  },
};

export interface TierContext {
  nucleus: Nucleus;
  sphere: number;      // 0 表示完全未命中
  stat: HoseStat | null;
  labile?: boolean;
  rules?: TierThresholds;
}

/**
 * 判定精度等级。规则单调降级：
 *  1. 未命中 → 3
 *  2. 活泼氢 → 3（交换/溶剂效应使查表值天然不可靠）
 *  3. 满足 green 全部条件 → 1；满足 yellow 全部条件 → 2；否则 → 3
 */
export function resolveTier(ctx: TierContext): AccuracyTier {
  const rules = ctx.rules ?? DEFAULT_TIER_THRESHOLDS[ctx.nucleus];
  if (!ctx.stat || ctx.sphere <= 0) return 3;
  if (ctx.labile) return 3;
  const { ncs } = ctx.stat;
  const std = ctx.stat.std ?? 0;
  const g = rules.green;
  if (ctx.sphere >= g.minSphere && ncs >= g.minNcs && std <= g.maxStd) return 1;
  const y = rules.yellow;
  if (ctx.sphere >= y.minSphere && ncs >= y.minNcs && std <= y.maxStd) return 2;
  return 3;
}
