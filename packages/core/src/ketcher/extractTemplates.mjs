import { SdfSerializer } from 'ketcher-core'

export async function readOfficialTemplates(readFile) {
  const bundlePath = new URL('../../../../node_modules/ketcher-react/dist/index.js', import.meta.url)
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
  return records
}
