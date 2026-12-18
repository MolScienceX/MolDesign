import { defineConfig } from '@playwright/test'

// 从 Electron 应用启动测试时，运行器会继承 ELECTRON_RUN_AS_NODE=1，
// 导致被测的 electron.exe / 安装版 MolDesign.exe 以 Node 模式启动并立即退出
// （表现为所有用例 "Process failed to launch!"）。必须在配置层删除，且只删一次足够——
// worker 与 driver 进程都从运行器继承环境。helpers.ts 里对单个 launch 的清理作为第二道保险。
delete process.env.ELECTRON_RUN_AS_NODE

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: [['list'], ['json', { outputFile: 'test-results/playwright-report.json' }]],
  projects: [
    { name: 'electron', testIgnore: '**/*.core.spec.ts' },
    { name: 'electron-core', testMatch: '**/*.core.spec.ts' },
    {
      name: 'web',
      testMatch: '**/*.core.spec.ts',
      use: {
        baseURL: 'http://127.0.0.1:5217',
        viewport: { width: 1440, height: 900 },
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
          : {},
      },
    },
  ],
  webServer: {
    command: 'npm run dev:web -- --host 127.0.0.1 --port 5217',
    url: 'http://127.0.0.1:5217',
    reuseExistingServer: true,
  },
})
