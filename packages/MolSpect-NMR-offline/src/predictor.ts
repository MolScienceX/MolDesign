/**
 * predictor.ts —— 门面：provider 路由与降级
 *
 * NmrPredictor 是 UI 层唯一需要打交道的类。它按注册顺序尝试 providers：
 * 默认仅注册本地 HOSE；若用户显式配置了远程 provider 且 preferRemote，
 * 则先走远程、失败自动降级本地（可关闭）。
 */

import { LocalHoseProvider } from './localHoseProvider';
import type {
  NmrPrediction,
  NmrPredictorProvider,
  PredictorInput,
} from './types';

export interface NmrPredictorOptions {
  providers?: NmrPredictorProvider[];
  /** 存在远程 provider 时是否优先使用（默认 false，即本地优先） */
  preferRemote?: boolean;
  /** 远程失败时是否降级到本地（默认 true） */
  fallbackToLocal?: boolean;
}

export class NmrPredictor {
  private providers: NmrPredictorProvider[];
  private preferRemote: boolean;
  private fallbackToLocal: boolean;

  constructor(options: NmrPredictorOptions = {}) {
    this.providers = options.providers?.length
      ? [...options.providers]
      : [new LocalHoseProvider()];
    this.preferRemote = options.preferRemote ?? false;
    this.fallbackToLocal = options.fallbackToLocal ?? true;
    this.sortProviders();
  }

  /** 注册额外 provider（例如启动时按设置注册远程服务） */
  registerProvider(provider: NmrPredictorProvider): void {
    this.providers.push(provider);
    this.sortProviders();
  }

  /** 按 preferRemote 稳定排序（本地/远程分组，组内保持注册顺序） */
  private sortProviders(): void {
    const rank = (p: NmrPredictorProvider): number =>
      this.preferRemote
        ? p.kind === 'remote' ? 0 : 1
        : p.kind === 'local' ? 0 : 1;
    this.providers = this.providers
      .map((p, i) => ({ p, i }))
      .sort((x, y) => rank(x.p) - rank(y.p) || x.i - y.i)
      .map(({ p }) => p);
  }

  get localProvider(): LocalHoseProvider | undefined {
    return this.providers.find(
      (p): p is LocalHoseProvider => p instanceof LocalHoseProvider,
    );
  }

  async predict(input: PredictorInput): Promise<NmrPrediction> {
    let lastError: unknown = null;
    for (const provider of this.providers) {
      if (provider.kind === 'remote' && !this.preferRemote) continue;
      try {
        if (!(await provider.isAvailable())) continue;
        return await provider.predict(input);
      } catch (err) {
        lastError = err;
        if (provider.kind === 'local' || !this.fallbackToLocal) break;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('所有预测引擎均不可用');
  }
}
