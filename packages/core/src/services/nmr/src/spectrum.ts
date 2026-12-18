/**
 * spectrum.ts —— 由预测信号生成可绘制的谱线数据
 *
 * 输出为纯数组，UI 可直接喂给 SVG polyline / canvas，无任何第三方依赖。
 * 线形为 Lorentzian（NMR 谱的自然线形），各信号按积分加权叠加。
 */

import type { NmrSignal } from './types';

export interface SpectrumOptions {
  /** 谱图横轴范围 ppm；默认按核种取常用范围 */
  from?: number;
  to?: number;
  /** 采样点数，默认 2048 */
  points?: number;
  /** 半峰宽 Hz，默认 1.0（1H）/ 2.0（13C 建议 2–3） */
  lineWidthHz?: number;
  /** 谱仪频率 MHz（用于把 Hz 线宽换算成 ppm），默认 400 */
  frequencyMHz?: number;
}

export interface SpectrumData {
  /** 横轴 ppm（左大右小，符合 NMR 习惯） */
  x: number[];
  /** 纵轴（已归一化到 0..1） */
  y: number[];
  /**
   * 每个**有 delta 的**信号对应的峰顶采样点序号（供峰高亮定位）。
   * 注意：delta 为 null（未命中）的信号不产生峰，不在此表中；
   * 请一律通过 signalId 与 NmrPrediction.signals 关联，不要按下标对应。
   */
  peakIndex: Array<{ signalId: string; pointIndex: number }>;
}

export function generateSpectrum(
  signals: NmrSignal[],
  options: SpectrumOptions = {},
): SpectrumData {
  const valid = signals.filter((s) => s.delta !== null);
  if (valid.length === 0) return { x: [], y: [], peakIndex: [] };

  const deltas = valid.map((s) => s.delta as number);
  const from = options.from ?? Math.max(...deltas) + 1;
  const to = options.to ?? Math.min(...deltas) - 1;
  const points = options.points ?? 2048;
  const freq = options.frequencyMHz ?? 400;
  const lwHz = options.lineWidthHz ?? 1.0;
  const lwPpm = lwHz / freq; // 半峰宽（ppm）

  const x = new Array<number>(points);
  const y = new Array<number>(points).fill(0);
  const step = (from - to) / (points - 1); // from > to，步长为正

  for (let i = 0; i < points; i++) x[i] = from - i * step;

  for (const s of valid) {
    const d = s.delta as number;
    const amp = s.integral;
    for (let i = 0; i < points; i++) {
      const dd = x[i] - d;
      y[i] += (amp * lwPpm * lwPpm) / (dd * dd + lwPpm * lwPpm);
    }
  }

  let max = 0;
  for (const v of y) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < points; i++) y[i] /= max;

  const peakIndex = valid.map((s) => {
    const i = Math.round(((from - (s.delta as number)) / (from - to)) * (points - 1));
    return { signalId: s.id, pointIndex: Math.max(0, Math.min(points - 1, i)) };
  });

  return { x, y, peakIndex };
}
