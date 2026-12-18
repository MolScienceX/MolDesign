import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as sourceFiles from './source-files.mjs'

const { collectFiles, relativePath, root } = sourceFiles

/**
 * 安装包资源必须是审核源码的子集：否则用户拿到的安装内容里会出现"源码中不存在"的文件。
 * 这里只解析 electron-builder.yml 的 extraResources[].from，够用且不引入 YAML 依赖。
 */
const builderConfig = readFileSync(path.join(root, 'shells/electron/electron-builder.yml'), 'utf8')
const fromEntries = [...builderConfig.matchAll(/^\s*-\s*from:\s*(.+)$/gm)]
  .map((match) => match[1].trim().replace(/^['"]|['"]$/g, ''))
  .filter((value) => value.length > 0 && !value.startsWith('dist'))

if (fromEntries.length === 0) {
  throw new Error('未从 electron-builder.yml 解析到任何 extraResources.from')
}

const sourceSet = new Set(collectFiles().map((file) => relativePath(file)))
const missing = fromEntries.filter((entry) => !sourceSet.has(entry))

if (missing.length > 0) {
  console.error('安装包资源不在审核源码内：')
  for (const entry of missing) console.error(`  - ${entry}`)
  process.exit(1)
}

console.log(`安装包资源 ${fromEntries.length} 项均在审核源码内`)
