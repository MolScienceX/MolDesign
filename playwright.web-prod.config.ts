import { defineConfig } from '@playwright/test'

/**
 * 生产 Web 构建的冒烟回归：跑的是 dist-web/ 静态产物，而不是 Vite dev server。
 * 先执行 `npm run build:web`，再由内置静态服务器托管 dist-web。
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  reporter: [['list'], ['json', { outputFile: 'test-results/playwright-web-prod-report.json' }]],
  projects: [
    { name: 'web-prod', testMatch: '**/*.core.spec.ts' },
  ],
  webServer: {
    command: 'node scripts/serve-dist-web.mjs',
    env: { PORT: '5218' },
    url: 'http://127.0.0.1:5218',
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
