import { pluginTrust } from './pluginTrust'
import { nmrPage } from '../nmrPage'
import path from 'node:path'
import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { Plugin } from 'vite'
import lockfile from '../../package-lock.json'
import pkg from '../../package.json'

// 版本哨兵：注入实际安装的 ketcher 版本（取自 lockfile，不手抄），供运行期与基线比对。
const KETCHER_RUNTIME_VERSION =
  (lockfile as unknown as { packages: Record<string, { version?: string }> })
    .packages['node_modules/ketcher-core']?.version ?? 'unknown'

// 构建标识用于在关于页定位打包日期和对应提交。
function buildCommit(): string {
  try {
    return execSync('git rev-parse --short=8 HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'nogit'
  } catch {
    return 'nogit'
  }
}

const BUILD_ID = `${pkg.productVersion}+${new Date().toISOString().slice(0, 10)}.${buildCommit()}`

/**
 * S04-01：诊断能力构建期开关。
 * - 默认 false（生产构建）：生产 bundle 经 DCE 后不包含诊断 IPC、preload 诊断通道与 OLE 故障注入；
 * - 只有 `npm run build:diagnostics`（显式 env）启用，且产物写入独立目录 `dist-test/`；
 * - 禁止用 `!app.isPackaged || env` 做生产保护——生产/诊断由构建期常量决定。
 */
const BUILD_DIAGNOSTICS = process.env.MOLDESIGN_BUILD_DIAGNOSTICS === '1'
const OUTPUT_ROOT = BUILD_DIAGNOSTICS ? 'dist-test' : 'dist'
const BUILD_FLAGS = { __BUILD_DIAGNOSTICS__: JSON.stringify(BUILD_DIAGNOSTICS) }

// S03-02：openchemlib-extended 的两个扩展文件在模块初始化时 require ml-matrix@5，
// 而该版本用 eval 生成运算符；生产 CSP 去掉 unsafe-eval 后会导致应用无法启动。
// 用无 eval 的等价实现替换这两个文件（原生功能不使用它们，但保持扩展方法可用）。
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

function productionCsp(): Plugin {
  return {
    name: 'production-csp',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        if (context.server) {
          return html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/, '')
        }
        return html
      },
    },
  }
}

export default defineConfig({
  main: {
    define: {
      ...BUILD_FLAGS,
      __PLUGIN_TRUST__: JSON.stringify(pluginTrust(BUILD_DIAGNOSTICS, process.env)),
    },
    plugins: [nmrPage(oclNoEvalShim(), true), externalizeDepsPlugin()],
    build: {
      outDir: path.resolve(__dirname, `../../${OUTPUT_ROOT}/main`),
      rollupOptions: { input: { index: path.resolve(__dirname, 'main/main.ts') } },
    },
  },
  preload: {
    define: BUILD_FLAGS,
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: path.resolve(__dirname, `../../${OUTPUT_ROOT}/preload`),
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, 'preload/preload.ts'),
          // B7-09B：只读核磁结果窗的专用 preload（最小权限，不含文档/安装通道）。
          nmrResult: path.resolve(__dirname, 'preload/nmrResultPreload.ts'),
          propertiesResult: path.resolve(__dirname, 'preload/chemicalPropertiesResultPreload.ts'),
        },
      },
    },
  },
  renderer: {
    root: path.resolve(__dirname, 'renderer'),
    publicDir: path.resolve(__dirname, '../../packages/core/src/public'),
    define: {
      global: 'globalThis',

      __KETCHER_RUNTIME_VERSION__: JSON.stringify(KETCHER_RUNTIME_VERSION),
      __BUILD_ID__: JSON.stringify(BUILD_ID),
      ...BUILD_FLAGS,
    },
    resolve: { alias: { events: 'events/' } },
    plugins: [nmrPage(oclNoEvalShim()), react(), productionCsp(), oclNoEvalShim()],
    build: {
      outDir: path.resolve(__dirname, `../../${OUTPUT_ROOT}/renderer`),
      rollupOptions: { input: path.resolve(__dirname, './renderer/index.html') },
    },
  },
})
