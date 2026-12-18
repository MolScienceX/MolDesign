import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { expect } from '@playwright/test'

/**
 * S04-03 运行期验证：
 * 1) 生产构建（`npm run build`）实际启动，设置全部旧环境变量 + localStorage 诊断开关：
 *    - 诊断 IPC 必须不可用（preload 兼容方法稳定 reject）；
 *    - `MOLDESIGN_OLE_FORCE_FAILURE=1` 不得触发静态降级（OLE 复制成功）。
 * 2) 诊断测试构建（`npm run build:diagnostics`）启动：
 *    - 诊断 IPC 可用；
 *    - 故障注入生效，静态降级提示出现。
 *
 * 用法：node scripts/verify-diagnostic-surface.mjs
 * 前置：本机有真实 Office 时 OLE 路径才完整；否则如实报失败。
 */
const LEGACY_ENV = {
  MOLDESIGN_ENABLE_DIAGNOSTICS: '1',
  MOLDESIGN_DIAGNOSTICS: '1',
  MOLDESIGN_OLE_FORCE_FAILURE: '1',
}

function runBuild(script) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  console.log(`\n$ npm run ${script}`)
  execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm run ${script}`], {
    cwd: process.cwd(),
    stdio: 'inherit',
    env,
  })
}

async function launch(label) {
  const env = {
    ...process.env,
    ...LEGACY_ENV,
    MOLDESIGN_USER_DATA_DIR: path.resolve('test-results', `diag-surface-${label}`),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: [label === 'production' ? '.' : 'dist-test'], cwd: process.cwd(), env })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  await page.evaluate(() => localStorage.setItem('moldesign:diagnostics', '1'))
  return { app, page }
}

async function probeCopy(label) {
  const { app, page } = await launch(label)
  try {
    const unavailable = await page.evaluate(async () => {
      try {
        await window.desktopApi.inspectClipboard()
        return 'available'
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })

    await page.evaluate(async () => {
      await window.ketcher.setMolecule('CCO')
      window.ketcher.editor.selection('all')
    })
    await app.evaluate(({ clipboard }) => clipboard.clear())
    await page.keyboard.press('Control+C')
    const helper = path.resolve('resources', 'office', 'MolDesign.Office.exe')
    const formats = () => JSON.parse(execFileSync(helper, ['inspect-clipboard'], { encoding: 'utf8', windowsHide: true }))
    if (label === 'production') {
      await expect.poll(formats, { timeout: 30_000 }).toEqual(expect.arrayContaining(['Embed Source', 'KET', 'CF_ENHMETAFILE']))
    } else {
      await page.getByRole('alert').filter({ hasText: '静态矢量图' }).waitFor({ timeout: 30_000 })
      await expect.poll(formats, { timeout: 30_000 }).toContain('CF_ENHMETAFILE')
      expect(formats()).not.toContain('Embed Source')
    }
    return unavailable
  } finally {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
      })
      .catch(() => undefined)
    await app.close().catch(() => undefined)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
  console.log(`PASS: ${message}`)
}

async function main() {
  console.log('\n=== 生产构建（无诊断面）===')
  runBuild('build')
  const production = await probeCopy('production')
  assert(/诊断功能仅在诊断测试构建中可用/.test(production), '生产构建的诊断 IPC 稳定不可用（preload 兼容方法 reject）')
  console.log('PASS: 生产构建在故障注入环境变量下写出了可编辑 OLE 和矢量格式')

  console.log('\n=== 诊断测试构建（保留故障注入）===')
  runBuild('build:diagnostics')
  const diagnostics = await probeCopy('diagnostics')
  assert(diagnostics === 'available', '诊断构建的诊断 IPC 可用')
  console.log('PASS: 诊断构建的故障注入生成静态 EMF 并显示降级提示')
  console.log('\nPASS: 诊断面构建期分离验证完成')
}

main().catch((error) => {
  console.error(`\nFAIL: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
