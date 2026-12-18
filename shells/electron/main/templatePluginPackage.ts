import { createHash } from 'node:crypto'
import { open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { validatePluginManifest } from '../../../packages/core/src/plugins/manifest'
import type { TemplatePlugin } from '../../../shared/templatePlugins'

const maxManifestBytes = 64 * 1024
const maxTemplateBytes = 512 * 1024
const maxPluginBytes = 2 * 1024 * 1024

async function readPackageFile(root: string, name: string, maxBytes: number): Promise<string> {
  if (name.split('/').some((part) => /[<>:"|?*\u0000-\u001f]|[. ]$/.test(part))) throw new Error('插件资源路径无效')
  const filePath = await realpath(path.join(root, name))
  const relative = path.relative(root, filePath)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('插件资源必须位于所选目录内')
  }
  const file = await open(filePath, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) throw new Error('插件资源类型或大小无效')
    const bytes = Buffer.alloc(info.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== info.size) throw new Error('读取时插件资源发生变化，请重试')
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset))
  } finally {
    await file.close()
  }
}

export async function readTemplatePlugin(directory: string): Promise<TemplatePlugin> {
  const root = await realpath(directory)
  const input: unknown = JSON.parse(await readPackageFile(root, 'manifest.json', maxManifestBytes))
  const checked = validatePluginManifest(input)
  if (!checked.ok) throw new Error(checked.errors[0].message)
  const { manifest, permissions } = checked
  if (manifest.entry || permissions.documentRead || permissions.documentWrite || permissions.clipboard
    || permissions.storage || permissions.network.length || permissions.ai) {
    throw new Error('当前只安装无代码和权限的纯数据模板插件')
  }
  const contributions = manifest.contributions ?? []
  if (contributions.length < 1 || contributions.length > 24) throw new Error('模板插件应包含 1 至 24 个模板')
  const created = new Date().toISOString()
  const templates: TemplatePlugin['templates'] = []
  let totalBytes = 0
  for (const contribution of contributions) {
    if (contribution.type !== 'template' || path.extname(contribution.file).toLowerCase() !== '.mol') {
      throw new Error('当前仅支持本地 MOL 模板贡献')
    }
    const content = await readPackageFile(root, contribution.file, maxTemplateBytes)
    totalBytes += Buffer.byteLength(content)
    if (totalBytes > maxPluginBytes) throw new Error('模板插件内容超过 2 MiB')
    if (!/\r?\nM  END(?:\r?\n|$)/.test(content)) throw new Error(`MOL 模板内容无效：${contribution.name}`)
    const contributionKey = createHash('sha256').update(contribution.id).digest('hex').slice(0, 24)
    templates.push({ id: `plugin.${manifest.id}/${contributionKey}`, name: contribution.name, content, created })
  }
  return { id: manifest.id, name: manifest.name, version: manifest.version, publisher: manifest.publisher, enabled: false, templates }
}
