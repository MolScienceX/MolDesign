import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 许可自动核对：把"第三方组件许可证证据"从人工维护变成可执行门禁。
 *
 * 三个层次：
 * 1. 每个直依赖都必须登记在 COMPONENTS 里（新增依赖不登记 → 失败）；
 * 2. 每个组件对应的许可证据文件必须存在且非空；
 * 3. 所有许可/声明文件必须出现在 electron-builder.yml 的 extraResources.from 中（即真正进安装包）。
 *
 * 组件归属不确定时写「待人工确认」，不要猜。本脚本不改任何许可文件。
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const THIRD_PARTY = 'build/THIRD_PARTY_NOTICES.txt'

/** 组件 → 生产依赖 → 许可证据文件（相对仓库根）。 */
const COMPONENTS = [
  {
    id: 'ketcher',
    note: 'Ketcher 三件套（Apache-2.0）',
    packages: ['ketcher-core', 'ketcher-react', 'ketcher-standalone'],
    files: ['build/APACHE-2.0.txt'],
  },
  {
    id: 'openchemlib',
    note: 'openchemlib-extended（BSD-3-Clause，NMR HOSE 引擎）',
    packages: ['openchemlib-extended'],
    files: ['build/BSD-3-Clause.txt'],
  },
  {
    id: 'lexical',
    note: 'Lexical 文本编辑（MIT，随 Ketcher 文本行为）',
    packages: ['lexical', '@lexical/selection'],
    files: [THIRD_PARTY],
  },
  {
    id: 'runtime',
    note: 'React / fflate / events / electron-store（MIT 等，见第三方声明汇总）',
    packages: ['react', 'react-dom', 'events', 'fflate', 'electron-store'],
    files: [THIRD_PARTY],
  },
]

/** 非 npm 依赖的许可证据。 */
const EXTRA_EVIDENCE = [
  { id: 'moldesign', note: '项目署名、品牌与安装协议', files: ['NOTICE', 'build/BRAND_NOTICE.txt', 'build/installer-agreement.txt'] },
  { id: 'nmr', note: 'NMR 引擎与数据（MIT + 开放数据）', files: ['build/NMR-MIT.txt'] },
  {
    id: 'nmrshiftdb2-data',
    note: 'nmrshiftdb2 数据（nmrshiftdb2 Database License，ODbL 衍生 + 4.5）',
    files: ['build/NMRShiftDB-DATA-LICENSE.txt'],
  },
  { id: 'fonts', note: 'Noto 字体（OFL）', files: ['packages/core/src/assets/fonts/OFL.txt'] },
]

const NMR_DATA_README = 'packages/core/src/public/nmr-data/README.md'

/** 与 HOSE JSON 同目录的许可全文：随 publicDir 进入桌面与 Web 两个构建（不走 extraResources）。 */
const NMR_DATA_LICENSE_IN_PUBLIC = 'packages/core/src/public/nmr-data/NMRShiftDB-DATA-LICENSE.txt'

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

function extraResourcesFrom() {
  const yml = read('shells/electron/electron-builder.yml')
  return [...yml.matchAll(/^\s*-\s*from:\s*(.+)$/gm)]
    .map((match) => match[1].trim().replace(/^['"]|['"]$/g, ''))
    .filter((value) => value.length > 0 && !value.startsWith('dist'))
}

const problems = []

// 1) 依赖登记完整性
const pkg = JSON.parse(read('package.json'))
if (pkg.license !== 'Apache-2.0' || JSON.parse(read('packages/plugin-sdk/package.json')).license !== pkg.license ||
    JSON.parse(read('package-lock.json')).packages[''].license !== pkg.license) {
  problems.push('项目、SDK 与依赖锁文件须使用一致的 Apache-2.0 标识')
}
const normalized = (text) => text.replace(/\r\n/g, '\n').trim()
const license = normalized(read('LICENSE'))
const notice = normalized(read('NOTICE'))
const agreement = normalized(readFileSync(path.join(root, 'build/installer-agreement.txt'), 'utf16le'))
if (!license.includes('Version 2.0, January 2004') || license !== normalized(read('build/APACHE-2.0.txt')) ||
    !agreement.endsWith(license)) {
  problems.push('项目、安装协议和随包 Apache License 2.0 正文不一致')
}
if (!notice.includes('MolDesign 项目作者及贡献者') || !notice.includes('MolDesign authors and contributors') ||
    !notice.includes('https://github.com/MolScienceX/MolDesign') || !agreement.includes(notice)) {
  problems.push('请核对双语 NOTICE、项目地址与安装协议署名')
}
const dependencies = Object.keys(pkg.dependencies ?? {})
const registered = new Map()
for (const component of COMPONENTS) {
  for (const name of component.packages) registered.set(name, component.id)
}
for (const name of dependencies) {
  if (!registered.has(name)) {
    problems.push(`生产依赖未登记许可归属：${name}（请在 scripts/check-licenses.mjs 的 COMPONENTS 中登记）`)
  }
}

// 2) 许可证据文件存在且非空
for (const component of [...COMPONENTS, ...EXTRA_EVIDENCE]) {
  for (const file of component.files) {
    const absolute = path.join(root, file)
    if (!existsSync(absolute)) {
      problems.push(`缺少许可证据文件：${file}（${component.id}：${component.note}）`)
      continue
    }
    if (statSync(absolute).size === 0) problems.push(`许可证据文件为空：${file}`)
  }
}

if (!existsSync(path.join(root, NMR_DATA_README))) {
  problems.push(`缺少 NMR 数据说明：${NMR_DATA_README}`)
} else if (!read(NMR_DATA_README).includes('NMRShiftDB')) {
  problems.push(`NMR 数据说明未声明 NMRShiftDB 来源：${NMR_DATA_README}`)
}

// HOSE 数据许可全文必须同时存在于 public（随两个构建）与 build（进安装包 licenses/）
for (const file of [NMR_DATA_LICENSE_IN_PUBLIC, 'build/NMRShiftDB-DATA-LICENSE.txt']) {
  if (!existsSync(path.join(root, file))) {
    problems.push(`缺少 nmrshiftdb2 数据许可全文：${file}`)
  } else if (statSync(path.join(root, file)).size === 0) {
    problems.push(`nmrshiftdb2 数据许可全文为空：${file}`)
  }
}

// 3) 所有许可文件必须进安装包
const fromEntries = extraResourcesFrom()
const shipped = new Set(fromEntries)
const mustShip = new Set([
  ...COMPONENTS.flatMap((component) => component.files),
  ...EXTRA_EVIDENCE.flatMap((component) => component.files),
  NMR_DATA_README,
])
for (const file of mustShip) {
  if (!shipped.has(file)) problems.push(`许可文件未进入安装包（electron-builder.yml extraResources.from 缺失）：${file}`)
}

if (problems.length > 0) {
  console.error('许可核对未通过：')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(`许可核对通过：${COMPONENTS.length} 个组件组、${EXTRA_EVIDENCE.length} 项额外证据、${mustShip.size} 个文件均在安装包资源内。`)
