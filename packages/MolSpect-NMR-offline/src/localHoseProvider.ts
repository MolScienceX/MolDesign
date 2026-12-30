/**
 * localHoseProvider.ts —— 本地 HOSE 查表预测器（默认引擎，纯离线）
 *
 * 查表策略：对每个等价原子组，从最深球层（5）向浅层（1）逐级查找，
 * 取第一个命中的统计记录（median 作为预测值）。该策略与
 * nmrdb.org 早期的 HOSE 预测器一致。
 */

import { buildHoseGroups } from './hoseEngine';
import { resolveTier, type TierThresholds } from './tiers';
import type {
  HoseDatabase,
  NmrPrediction,
  NmrPredictorProvider,
  NmrSignal,
  Nucleus,
  PredictorInput,
} from './types';

export const ENGINE_ID = 'hose-local';
export const ENGINE_VERSION = '0.2.1';
/**
 * 数据库版本：NMRShiftDB 2026-03-15 快照（58,188 条记录，44,660 条带归属谱图）
 * 用 scripts/build-hose-db.mjs 重建，并与 cheminfo 发布的 nmrshiftdb2 静态表取并集
 * （重叠码以新库为准，旧库独有码保留以扩大覆盖）。
 * 规模：1H 球4×10,913 / 球5×44,479（165k 引用）；
 *       13C 球4×112,803 / 球5×154,439（379–417k 引用）。
 */
export const DB_VERSION = 'nmrshiftdb2-20260315-union';

export interface LocalHoseProviderOptions {
  /** 1H 数据库；不传则需在 predict 前通过 setDatabases 注入 */
  h1?: HoseDatabase;
  /** 13C 数据库 */
  c13?: HoseDatabase;
  /** 覆盖默认精度阈值 */
  tierRules?: Partial<Record<Nucleus, TierThresholds>>;
  /** 查表最深球层（默认 5，即使用全部） */
  maxSphere?: number;
}

export class LocalHoseProvider implements NmrPredictorProvider {
  readonly id = ENGINE_ID;
  readonly kind = 'local' as const;

  private dbs: Partial<Record<Nucleus, HoseDatabase>>;
  private tierRules?: Partial<Record<Nucleus, TierThresholds>>;
  private maxSphere: number;

  constructor(options: LocalHoseProviderOptions = {}) {
    this.dbs = { '1H': options.h1, '13C': options.c13 };
    this.tierRules = options.tierRules;
    this.maxSphere = options.maxSphere ?? 5;
  }

  /** 延迟注入数据库（例如应用启动后异步加载 JSON 再注入） */
  setDatabases(dbs: Partial<Record<Nucleus, HoseDatabase>>): void {
    this.dbs = { ...this.dbs, ...dbs };
  }

  isAvailable(): boolean {
    return true; // 纯本地，恒可用（数据库缺失时在 predict 阶段报错）
  }

  predict(input: PredictorInput): Promise<NmrPrediction> {
    const db = this.dbs[input.nucleus];
    if (!db) {
      return Promise.reject(
        new Error(`本地 ${input.nucleus} HOSE 数据库未加载`),
      );
    }
    const { displayMolfile, groups } = buildHoseGroups(
      input.structure,
      input.nucleus,
    );

    const signals: NmrSignal[] = groups.map((g, idx) => {
      let stat = null;
      let sphere = 0;
      const deepest = Math.min(g.hose.length, this.maxSphere, db.length);
      for (let s = deepest; s >= 1; s--) {
        const table = db[s - 1];
        const hit = table ? table[g.hose[s - 1]] : undefined;
        if (hit) {
          stat = hit;
          sphere = s;
          break;
        }
      }
      const tier = resolveTier({
        nucleus: input.nucleus,
        sphere,
        stat,
        labile: g.labile,
        rules: this.tierRules?.[input.nucleus],
      });
      return {
        id: `s${idx}`,
        delta: stat ? stat.median : null,
        tier,
        sphere,
        stat,
        atomIndices: g.atomIndices,
        integral: g.atomIndices.length,
        labile: g.labile || undefined,
        attachedTo: g.attachedTo,
      };
    });

    signals.sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0));

    return Promise.resolve({
      nucleus: input.nucleus,
      displayMolfile,
      signals,
      meta: {
        engine: ENGINE_ID,
        engineVersion: ENGINE_VERSION,
        dbVersion: DB_VERSION,
        predictedAt: new Date().toISOString(),
      },
    });
  }
}
