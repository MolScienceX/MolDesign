/**
 * index.ts —— 模块公共出口
 */

export * from './types';
export * from './tiers';
export { LocalHoseProvider, ENGINE_ID, ENGINE_VERSION, DB_VERSION } from './localHoseProvider';
export type { LocalHoseProviderOptions } from './localHoseProvider';
export { NmrPredictor } from './predictor';
export type { NmrPredictorOptions } from './predictor';
export { generateSpectrum } from './spectrum';
export type { SpectrumOptions, SpectrumData } from './spectrum';

import type { HoseDatabase } from './types';

/**
 * 加载内置数据库的便捷函数。
 * @param loader 加载 JSON 的函数。Electron 渲染进程可用
 *   `(path) => fetch(path).then(r => r.json())`；
 *   主进程可用 fs 读取后 JSON.parse。
 * @param baseUrl 数据目录（默认相对路径 './data'）
 */
export async function loadBuiltinDatabases(
  loader: (path: string) => Promise<unknown>,
  baseUrl = './data',
): Promise<{ h1: HoseDatabase; c13: HoseDatabase }> {
  const [h1, c13] = await Promise.all([
    loader(`${baseUrl}/h1.hose.json`),
    loader(`${baseUrl}/c13.hose.json`),
  ]);
  return { h1: h1 as HoseDatabase, c13: c13 as HoseDatabase };
}
