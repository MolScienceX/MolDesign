import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 不进入审核源码的目录（依赖、构建产物、测试输出、原生构建中间物）。 */
export const EXCLUDED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'dist-web',
  'release',
  'test-results',
  'playwright-report',
  'coverage',
  '.git',
  '.vs',
  '__pycache__',
  '.installer-test',
  '.nmr-source',
  'dist-test',
  'shots',
])

/**
 * 审核源码必须包含的关键文件。
 * 新增平台/壳层/服务时在这里登记，避免"打包成功但源码缺文件"。
 */
export const REQUIRED_FILES = [
  'LICENSE',
  'README.md',
  'FORMAT-MOLD.md',
  'NOTICE',
  'build/APACHE-2.0.txt',
  'scripts/extract-templates.mjs',
  'shared/templatesBuiltin.json',
  'shared/fonts.ts',
  'shared/menuActions.ts',
  'shells/web/browserPlatform.ts',
  'packages/core/src/ketcher/UPSTREAM-ASSUMPTIONS.md',
  'packages/core/src/ketcher/index.ts',
  'packages/MolSpect-NMR-offline/predict.worker.ts',
  'packages/core/src/plugins/officialNmr.ts',
  'shells/web/main.tsx',
  'shells/web/vite.config.ts',
  'tests/e2e/editor.core.spec.ts',
  'tests/e2e/input-handling.spec.ts',
  'shared/desktopContracts.ts',
  'packages/core/tsconfig.json',
  'shells/electron/main/ipc/handle.ts',
  'shells/electron/main/ipc/files.ts',
  'shells/electron/main/ipc/preferences.ts',
  'shells/electron/main/ipc/office.ts',
  'shells/electron/renderer/main.tsx',
  'shells/electron/preload/preload.ts',
  'packages/core/src/services/document/documentArrangement.ts',
  'eslint.config.mjs',
  'scripts/check-licenses.mjs',
  'scripts/check-package-consistency.mjs',
  'tests/e2e/offline.core.spec.ts',
  'tests/e2e/layout.core.spec.ts',
  'tests/e2e/ui-copy.core.spec.ts',
  'tests/e2e/context-menu.core.spec.ts',
  'tests/unit/exportBounds.test.ts',
  'packages/core/src/services/nmr/nucleusLabel.ts',
  'packages/core/src/public/favicon.svg',
  'tests/unit/corePurity.test.ts',
  'tests/unit/nmrRemoteGate.test.ts',
  'tests/unit/upstreamSurface.test.ts',
  'packages/core/src/ketcher/upstreamSurface.ts',
  'shells/electron/preload/desktop-api.d.ts',
  'packages/core/src/components/canvas/GridLayer.tsx',
  'packages/core/src/components/commands/SymbolPanel.tsx',
  'packages/core/src/components/nmr/NmrWindow.tsx',
  'packages/core/src/services/document/documentService.ts',
  'packages/core/src/services/document/documentStore.ts',
  'packages/core/src/services/document/documentClipboard.ts',
  'packages/core/src/services/canvas/structureGeometry.ts',
  'tests/e2e/issues-14x.spec.ts',
  'tests/e2e/issues-14x-canvas.spec.ts',
  'tests/e2e/issues-14x-ui.spec.ts',
  'tests/unit/testHarness.test.ts',
  'tests/unit/menuActions.test.ts',
  'tests/unit/ketcherSurface.test.ts',
  'packages/MolSpect-NMR-offline/view/Result.tsx',
  'packages/core/src/services/nmr/nmrService.ts',
  'packages/MolSpect-NMR-offline/src/index.ts',
  'packages/MolSpect-NMR-offline/nmr-data/h1.hose.json',
  'packages/MolSpect-NMR-offline/nmr-data/c13.hose.json',
  'packages/MolSpect-NMR-offline/nmr-data/NMRShiftDB-DATA-LICENSE.txt',
  'build/NMRShiftDB-DATA-LICENSE.txt',
  'resources/native-hashes.json',
  'resources/native-inputs.json',
  'tests/unit/nativeDelivery.test.ts',
  'scripts/verify-native.mjs',
  'shells/electron/main/officeAuthorization.ts',
  'tests/unit/officeAuthorization.test.ts',
  'tests/unit/csp.test.ts',
  'packages/core/src/ketcher/EditorSession.ts',
  'tests/unit/editorSession.test.ts',
  'shells/electron/shared/buildFlags.ts',
  'scripts/build-diagnostics.mjs',
  'scripts/check-diagnostics-surface.mjs',
  'scripts/check-diagnostics-surface.d.mts',
  'scripts/verify-diagnostic-surface.mjs',
  'tests/unit/ipcDiagnosticsBuild.test.ts',
  'tests/unit/diagnosticsSurface.test.ts',
  'tests/e2e/csp.core.spec.ts',
  'packages/plugin-sdk/package.json',
  'packages/plugin-sdk/tsconfig.json',
  'packages/plugin-sdk/tsconfig.build.json',
  'packages/plugin-sdk/src/apiVersion.ts',
  'packages/plugin-sdk/src/manifest.ts',
  'packages/plugin-sdk/src/errors.ts',
  'packages/plugin-sdk/src/index.ts',
  'tests/unit/pluginSdkBoundary.test.ts',
  'packages/core/src/plugins/apiVersion.ts',
  'packages/core/src/plugins/permissions.ts',
  'packages/core/src/plugins/manifest.ts',
  'packages/core/src/plugins/index.ts',
  'tests/unit/pluginManifest.test.ts',
  'packages/core/src/plugins/registry.ts',
  'packages/core/src/plugins/contributions/index.ts',
  'packages/core/src/plugins/rpc/index.ts',
  'tests/unit/pluginRegistry.test.ts',
  'tests/unit/pluginBoundaries.test.ts',
  '.github/workflows/verify.yml',
]

function shouldSkip(relative, name) {
  const parts = relative.split(path.sep)
  if (parts.some((part) => EXCLUDED_DIRECTORIES.has(part))) return true
  if (parts[0] === 'native' && parts[1] === 'ole' && parts[2] === 'out') return true
  if (name === '.env' || name.startsWith('.env.')) return true
  return ['.key', '.p12', '.pfx'].includes(path.extname(name).toLowerCase())
}

/** 递归收集应进入审核源码的文件绝对路径。 */
export function collectFiles(directory = root, files = []) {
  for (const name of readdirSync(directory)) {
    const file = path.join(directory, name)
    const relative = path.relative(root, file)
    if (shouldSkip(relative, name)) continue
    if (statSync(file).isDirectory()) collectFiles(file, files)
    else files.push(file)
  }
  return files
}

/** 把绝对路径转成仓库内的 POSIX 相对路径（与 electron-builder 配置写法一致）。 */
export function relativePath(file) {
  return path.relative(root, file).split(path.sep).join('/')
}
