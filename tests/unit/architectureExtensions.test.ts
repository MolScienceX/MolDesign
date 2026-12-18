import { describe, expect, it, vi } from 'vitest'
import type { Conformer } from '../../packages/plugin-sdk/src/geometry'
import type { GeometryExporterContribution } from '../../packages/plugin-sdk/src/manifest'
import { buildContributionIndex } from '../../packages/core/src/plugins/contributions'
import { validatePluginManifest } from '../../packages/core/src/plugins/manifest'
import { molecularSource, prepareGeometryExport, writeGeometryExport } from '../../packages/core/src/services/export/geometryExchange'
import type { DocumentFiles } from '../../packages/core/src/platform/documents'
import { createBrowserStore } from '../../shells/web/browserStore'
import { message, normalizeLocale } from '../../shared/i18n'
import { conformers, sampleKet } from '../fixtures/pluginMold'

const exporter: GeometryExporterContribution = { type: 'geometry-exporter', id: 'example.input', title: 'Gaussian input', extensions: ['gjf', 'com'] }
const manifest = { id: 'example.geometry', version: '1.0.0', apiVersion: '1.1.0', name: 'Geometry', publisher: 'Example',
  contributions: [{ type: 'view3d', id: 'example.view', title: 'Conformers' }, exporter], permissions: { documentRead: true } }

describe('可扩展架构契约', () => {
  it('新贡献点需要兼容版本和文档权限，旧清单仍可登记', () => {
    const result = validatePluginManifest(manifest)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('manifest')
    const index = buildContributionIndex([result])
    expect(index.views3d()).toHaveLength(1)
    expect(index.geometryExporters()[0].contribution).toEqual(exporter)
    for (const override of [{ permissions: {} }, { apiVersion: '1.0.0' }, { contributions: [{ ...exporter, extensions: ['../x'] }] }]) {
      expect(validatePluginManifest({ ...manifest, ...override }).ok).toBe(false)
    }
    expect(validatePluginManifest({ ...manifest, apiVersion: '1.0.0', contributions: [] }).ok).toBe(true)
  })
  it('导出采用同一来源、完整的有单位坐标及明确的电荷和多重度', () => {
    const ids = ['atom-1', 'atom-2']
    expect(() => molecularSource(sampleKet.replace('"label":"C"', '"label":"R"'), 'mol0', ids)).toThrow(/普通原子/)
    const source = molecularSource(sampleKet, 'mol0', ids)
    const conformer: Conformer = { id: 'B', binding: source.binding, unit: 'angstrom', coordinates: [
      { atomId: ids[1], xyz: [1.4, 0, 0] }, { atomId: ids[0], xyz: [0, 0, 0] }] }
    const spec = { charge: 0, multiplicity: 1 }
    const descriptor = conformers().descriptor
    expect(prepareGeometryExport(sampleKet, descriptor, conformer, spec).source.bonds).toEqual([{ from: ids[0], to: ids[1], order: 1 }])
    expect(() => prepareGeometryExport(sampleKet.replace('"type":1', '"type":2'), descriptor, conformer, spec)).toThrow(/待复核/)
    expect(() => prepareGeometryExport(sampleKet, descriptor, { ...conformer, binding: { ...source.binding, atomIds: [...ids].reverse() } }, spec)).toThrow()
    expect(() => prepareGeometryExport(sampleKet, descriptor, { ...conformer, coordinates: [conformer.coordinates[0], conformer.coordinates[0]] }, spec)).toThrow()
    expect(() => prepareGeometryExport(sampleKet, descriptor, conformer, { charge: 0, multiplicity: 0 })).toThrow()
  })
  it('插件输出经过宿主选择目标，取消或切换来源后放弃写入', async () => {
    const ref = { id: 'opaque:17', displayName: 'sample.gjf' }
    const chooseTarget = vi.fn<DocumentFiles['chooseTarget']>().mockResolvedValue({ ref, formatIndex: 0 })
    const write = vi.fn<DocumentFiles['write']>()
    const exportText = (current: () => boolean) => writeGeometryExport({ chooseTarget, write }, exporter, 'sample.gjf', { text: 'example text' }, current)
    expect(await exportText(() => true)).toBe(true)
    expect(write).toHaveBeenCalledWith(ref, { content: 'example text' })
    chooseTarget.mockResolvedValueOnce(null)
    expect(await exportText(() => true)).toBe(false)
    expect(await exportText(vi.fn().mockReturnValueOnce(true).mockReturnValue(false))).toBe(false)
    expect(write).toHaveBeenCalledTimes(1)
  })
  it('浏览器语言偏好跨启动保留，用户保存的名称不随语言改变', async () => {
    const data = new Map<string, string>()
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } } as Storage
    data.set('moldesign:store:preferences', 'null')
    const first = createBrowserStore(storage)
    await first.setRecentTemplates(['自定义 / My template'])
    await first.setLanguage!('en')
    expect(await first.getLanguage!()).toEqual({ active: 'zh-CN', preferred: 'en' })
    const next = createBrowserStore(storage)
    expect(await next.getLanguage!()).toEqual({ active: 'en', preferred: 'en' })
    expect(await next.getRecentTemplates()).toEqual(['自定义 / My template'])
    expect(normalizeLocale('unknown')).toBe('zh-CN')
    expect(message('menu.file', '', 'en')).toBe('File')
    expect(message('future.label', '新命令', 'en')).toBe('新命令')
  })
})
