import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readTemplatePlugin } from '../../shells/electron/main/templatePluginPackage'

let folder: string
const manifest = {
  id: 'local.templates', name: 'Local templates', version: '1.0.0', publisher: 'Sample', apiVersion: '1.1.0',
  contributions: [{ id: 'local.carbon', type: 'template', name: 'Carbon', category: 'organic', file: 'carbon.mol' }],
}

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'moldesign-data-plugin-'))
  await writeFile(path.join(folder, 'carbon.mol'), 'Carbon\n  MolDesign\n\n  1  0  0  0  0  0            999 V2000\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\nM  END\n')
})
afterEach(async () => { await rm(folder, { force: true, recursive: true }) })

async function load(overrides: Record<string, unknown> = {}) {
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ ...manifest, ...overrides }))
  return readTemplatePlugin(folder)
}

it('安装提取纯数据并生成稳定模板 ID，新安装插件默认停用', async () => {
  const first = await load()
  const second = await load()
  expect(first.enabled).toBe(false)
  expect(first.templates[0].content).toContain('V2000')
  expect(first.templates[0].id).toBe(second.templates[0].id)
})

it('拒绝脚本、权限、目录逃逸或错误模板', async () => {
  await expect(load({ entry: 'main.js' })).rejects.toThrow('纯数据模板插件')
  await expect(load({ permissions: { documentWrite: true } })).rejects.toThrow('纯数据模板插件')
  await expect(load({ contributions: [{ ...manifest.contributions[0], file: '../carbon.mol' }] })).rejects.toThrow()
  await writeFile(path.join(folder, 'carbon.mol'), 'invalid')
  await expect(load()).rejects.toThrow('MOL 模板内容无效')
})
