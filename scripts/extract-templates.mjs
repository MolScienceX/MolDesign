import { readFile, writeFile } from 'node:fs/promises'
import { SdfSerializer } from 'ketcher-core'

const bundlePath = new URL('../node_modules/ketcher-react/dist/index.js', import.meta.url)
const bundle = await readFile(bundlePath, 'utf8')
const match = bundle.match(/var templatesRawData\$2 = ("(?:\\.|[^"\\])*");/)
if (!match) throw new Error('未找到 Ketcher 官方模板数据 templatesRawData$2')
const raw = JSON.parse(match[1])
const serializer = new SdfSerializer()
const items = serializer.deserialize(raw)
const records = items.map((item, index) => ({
  id: `official-${index}-${item.struct.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'template'}`,
  name: item.struct.name,
  content: serializer.serialize([item]),
  created: '',
  builtIn: true,
  group: String(item.props.group ?? 'Other'),
}))
const output = new URL('../shared/templatesBuiltin.json', import.meta.url)
await writeFile(output, `${JSON.stringify(records, null, 2)}\n`, 'utf8')
const groups = new Set(records.map((record) => record.group))
console.log(`已提取 ${records.length} 个官方模板，${groups.size} 个分类：${[...groups].join('、')}`)
if (records.length < 270 || groups.size !== 14) throw new Error('官方模板数量或分类与 3.21.0 基线不符')
