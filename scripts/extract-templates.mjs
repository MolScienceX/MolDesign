import { readFile, writeFile } from 'node:fs/promises'
import { readOfficialTemplates } from '../packages/core/src/ketcher/extractTemplates.mjs'

const records = await readOfficialTemplates(readFile)
const output = new URL('../shared/templatesBuiltin.json', import.meta.url)
await writeFile(output, `${JSON.stringify(records, null, 2)}\n`, 'utf8')
const groups = new Set(records.map((record) => record.group))
console.log(`已提取 ${records.length} 个官方模板，${groups.size} 个分类：${[...groups].join('、')}`)
if (records.length < 270 || groups.size !== 14) throw new Error('官方模板数量或分类与 3.21.0 基线不符')
