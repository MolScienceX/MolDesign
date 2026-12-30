import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './source-files.mjs'

/**
 * S04-03：生产/诊断 bundle 诊断面扫描。
 * 扫描必须能识别字符串“确实不存在”，而不是只跑空断言：
 * - `findDiagnosticMarkers` 是纯函数，单测用正/反样例证明检测有效；
 * - CLI 在生产 bundle 中命中任一标记即失败，在诊断 main/preload 中分别核对预期标记。
 */
export const DIAGNOSTIC_MARKERS = [
  'office:inspect-clipboard',
  'office:inspect-emf',
  'office:inspect',
  'diagnostics:office-copy-count',
  'diagnostics:write',
  'MOLDESIGN_OLE_FORCE_FAILURE',
  'MOLDESIGN_ENABLE_DIAGNOSTICS',
  'MOLDESIGN_DIAGNOSTICS',
  // B7-09B-R2：核磁结果窗转换延迟只在诊断构建可注入，生产 Web/桌面渲染不得含该入口。
  '__MOLDESIGN_DIAG_NMR_CONVERT_DELAY__',
  '__MOLDESIGN_DIAG_FORMULA__',
  'MD_TEST_TRUST_',
  '测试注入：OLE 服务不可用',
]

export function findDiagnosticMarkers(text) {
  return DIAGNOSTIC_MARKERS.filter((marker) => text.includes(marker))
}

/** 递归收集某目录下的 JS/HTML 产物（相对仓库根）。 */
function collect(directory, pattern) {
  const folder = path.join(root, directory)
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true })
    .filter((name) => pattern.test(name))
    .map((name) => path.join(directory, name))
}

const DESKTOP_FILE_PATTERN = /\.(?:c?js|mjs|html)$/
const WEB_FILE_PATTERN = /\.(?:c?js|mjs|html)$/
const RENDERER_JS_PATTERN = /\.(?:c?js|mjs)$/

function desktopFiles() {
  return [
    'dist/main/index.js',
    'dist/preload/index.js',
    'dist/renderer/index.html',
    ...collect('dist/main', DESKTOP_FILE_PATTERN),
    ...collect('dist/preload', DESKTOP_FILE_PATTERN),
    ...collect('dist/renderer', DESKTOP_FILE_PATTERN),
  ]
}

function webFiles() {
  return ['dist-web/index.html', ...collect('dist-web', WEB_FILE_PATTERN)]
}

const diagnosticChannels = DIAGNOSTIC_MARKERS.filter((marker) => marker.includes(':'))
const expectedDiagnostics = {
  'dist-test/main/index.js': [...diagnosticChannels, 'MOLDESIGN_OLE_FORCE_FAILURE'],
  'dist-test/preload/index.js': diagnosticChannels,
}

function scan(files, expectation, missingHint) {
  const problems = []
  for (const relative of new Set(files)) {
    const absolute = path.join(root, relative)
    if (!existsSync(absolute)) {
      problems.push(`缺少构建产物：${relative}（${missingHint}）`)
      continue
    }
    const text = readFileSync(absolute, 'utf8')
    const found = findDiagnosticMarkers(text)
    const daily = process.env.MOLDESIGN_PLUGIN_TEST_KEY
    const backup = process.env.MOLDESIGN_PLUGIN_TEST_BACKUP_KEY
    if (daily && text.includes(daily)) found.push('plugin test public key')
    if (backup && text.includes(backup)) found.push('plugin backup test public key')
    if (expectation === 'absent' && text.includes('dist-test/main/')) problems.push(relative + ' 引用了诊断入口')
    if (expectation === 'absent' && found.length > 0) {
      problems.push(`${relative} 仍包含诊断标记：${found.join(', ')}`)
    }
    if (expectation === 'present') {
      for (const marker of expectedDiagnostics[relative]) {
        const exists = marker.includes(':')
          ? text.includes("'" + marker + "'") || text.includes('"' + marker + '"')
          : text.includes(marker)
        if (!exists) problems.push(relative + ' 缺少预期诊断标记：' + marker)
      }
    }
  }
  return problems
}

/** 生产桌面：只要求桌面产物，单独核验桌面时不需要 dist-web。 */
function desktopProblems() {
  return scan(desktopFiles(), 'absent', '先运行 npm run build')
}

/** 生产 Web：显式核验或双端核验时才要求，缺少入口时只提示 build:web。 */
function webProblems() {
  if (!existsSync(path.join(root, 'dist-web', 'index.html'))) {
    return ['缺少 dist-web/index.html（显式核验双端前先运行 npm run build:web）']
  }
  return scan(webFiles(), 'absent', '先运行 npm run build:web')
}

/** 诊断构建：renderer 目录缺失或没有 JS 都必须失败，而不是静默通过。 */
function diagnosticsProblems() {
  const problems = scan(Object.keys(expectedDiagnostics), 'present', '先运行 npm run build:diagnostics')
  const folder = path.join(root, 'dist-test', 'renderer')
  if (!existsSync(folder)) {
    problems.push('缺少诊断渲染目录 dist-test/renderer（先运行 npm run build:diagnostics）')
    return problems
  }
  const rendererFiles = collect('dist-test/renderer', RENDERER_JS_PATTERN)
  if (rendererFiles.length === 0) {
    problems.push('诊断渲染目录 dist-test/renderer 没有 JS 资源（先运行 npm run build:diagnostics）')
    return problems
  }
  // 渲染资源可能拆成多个 chunk：只要任一 chunk 保留入口即可。
  const text = rendererFiles.map((relative) => readFileSync(path.join(root, relative), 'utf8')).join('\n')
  for (const marker of ['__MOLDESIGN_DIAG_NMR_CONVERT_DELAY__', '__MOLDESIGN_DIAG_FORMULA__']) {
    if (!text.includes(marker)) problems.push('dist-test/renderer 缺少预期诊断标记：' + marker)
  }
  return problems
}

const MODES = {
  production: { scope: 'desktop', label: '生产桌面 bundle 无诊断标记' },
  'production:desktop': { scope: 'desktop', label: '生产桌面 bundle 无诊断标记' },
  'production:web': { scope: 'web', label: '生产 Web bundle 无诊断标记' },
  'production:both': { scope: 'both', label: '生产双端 bundle 无诊断标记' },
  diagnostics: { scope: 'diagnostics', label: '诊断 bundle 标记齐全' },
}

function main() {
  const mode = process.argv[2] ?? 'production'
  // 只接受 MODES 自身声明的键：constructor / __proto__ / toString 等原型属性不得当作模式。
  const selected = Object.hasOwn(MODES, mode) ? MODES[mode] : undefined
  if (!selected) {
    console.error('用法：node scripts/check-diagnostics-surface.mjs [production|production:desktop|production:web|production:both|diagnostics]')
    process.exit(2)
  }
  let problems = []
  if (selected.scope === 'desktop') problems = desktopProblems()
  else if (selected.scope === 'web') problems = webProblems()
  else if (selected.scope === 'both') problems = [...desktopProblems(), ...webProblems()]
  else problems = diagnosticsProblems()

  if (problems.length > 0) {
    console.error(`诊断面扫描失败（${mode}）：`)
    for (const problem of problems) console.error(`- ${problem}`)
    process.exit(1)
  }
  console.log(`诊断面扫描通过（${mode}）：${selected.label}`)
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (import.meta.url === entry) main()
