import { nmrPage } from '../nmrPage'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import lockfile from '../../package-lock.json'
import pkg from '../../package.json'

// 版本哨兵：注入实际安装的 ketcher 版本（取自 lockfile，不手抄），供运行期与基线比对。
const KETCHER_RUNTIME_VERSION =
  (lockfile as unknown as { packages: Record<string, { version?: string }> })
    .packages['node_modules/ketcher-core']?.version ?? 'unknown'

// 构建标识：与 Electron 壳保持一致。
function buildCommit(): string {
  try {
    return execSync('git rev-parse --short=8 HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'nogit'
  } catch {
    return 'nogit'
  }
}

const BUILD_ID = `${pkg.productVersion}+${new Date().toISOString().slice(0, 10)}.${buildCommit()}`

// S03-02：openchemlib-extended 的两个扩展文件会 require ml-matrix@5（模块初始化用 eval），
// 生产 CSP 移除 unsafe-eval 后用无 eval 的等价实现替换。
const OCL_SHIMS = path.resolve(__dirname, '../../scripts/shims')

function oclNoEvalShim(): Plugin {
  return {
    name: 'ocl-no-eval-shim',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!resolved) return null
      const id = resolved.id.replace(/\\/g, '/')
      if (id.endsWith('openchemlib-extended/lib/extend/getAllPaths.js')) {
        return path.join(OCL_SHIMS, 'ocl-getAllPaths.cjs')
      }
      if (id.endsWith('openchemlib-extended/lib/extend/getConnectivityMatrix.js')) {
        return path.join(OCL_SHIMS, 'ocl-getConnectivityMatrix.cjs')
      }
      return null
    },
  }
}

/**
 * 开发服务器专用 CSP：Vite dev 对 openchemlib-extended 做依赖预打包时仍会保留
 * ml-matrix 的 eval，因此只在 dev 注入 unsafe-eval；生产模板与产物保持严格 CSP。
 */
function devCsp(): Plugin {
  return {
    name: 'web-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        "script-src 'self' 'wasm-unsafe-eval'",
        "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'",
      ).replace("connect-src 'self'", "connect-src 'self' ws: wss:")
    },
  }
}

// Web 生产包也携带关于页列出的文件，和桌面版共用源文件。
function licenseFiles(): Plugin {
  const sources = {
    'APACHE-2.0.txt': 'LICENSE',
    'NOTICE.txt': 'NOTICE',
    'BRAND_NOTICE.txt': 'build/BRAND_NOTICE.txt',
    'THIRD_PARTY_NOTICES.txt': 'build/THIRD_PARTY_NOTICES.txt',
    'NMRShiftDB-DATA-LICENSE.txt': 'build/NMRShiftDB-DATA-LICENSE.txt',
    'NMR-DATA.md': 'packages/MolSpect-NMR-offline/nmr-data/README.md',
    'NMR-MIT.txt': 'build/NMR-MIT.txt',
    'BSD-3-Clause.txt': 'build/BSD-3-Clause.txt',
    'Noto-OFL.txt': 'packages/core/src/assets/fonts/OFL.txt',
  }
  return {
    name: 'web-license-files',
    apply: 'build',
    generateBundle() {
      for (const [file, source] of Object.entries(sources)) {
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/' + file,
          source: readFileSync(path.resolve(__dirname, '../..', source)),
        })
      }
    },
  }
}

export default defineConfig({
  define: {
    global: 'globalThis',

    process: JSON.stringify({ env: {}, browser: true }),
    __KETCHER_RUNTIME_VERSION__: JSON.stringify(KETCHER_RUNTIME_VERSION),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
    // 生产 Web 明确关闭诊断能力：让仅诊断构建使用的分支在 DCE 后消失。
    __BUILD_DIAGNOSTICS__: 'false',
  },
  resolve: { alias: { events: 'events/' } },
  publicDir: path.resolve(__dirname, '../../packages/core/src/public'),
  plugins: [nmrPage(oclNoEvalShim()), react(), oclNoEvalShim(), devCsp(), licenseFiles()],
  build: {
    outDir: path.resolve(__dirname, '../../dist-web'),
    emptyOutDir: true,
  },
})
