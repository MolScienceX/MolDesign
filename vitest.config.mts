import { availableParallelism } from 'node:os'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 单元测试默认按“生产构建”语义运行：诊断分支为 false，测试通过 vi.mock 单独覆盖诊断构建。
  define: { __BUILD_DIAGNOSTICS__: 'false' },
  test: {
    environment: 'node',
    // 高核数机器同时加载过多编辑器模块会挤占 S13 的 5 秒限时。
    maxWorkers: Math.min(8, availableParallelism()),
    setupFiles: ['tests/unit/platformTestSetup.ts'],
    include: ['tests/unit/**/*.test.ts', 'tests/contract/**/*.test.ts'],
  },
})
