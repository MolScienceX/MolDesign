import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserStore } from '../../shells/web/browserStore'
import { DEFAULT_COMMAND_LAYOUT } from '../../shared/commandLayout'

const samples = {
  'recent-files': { recentFiles: ['C:\\samples\\ethanol.mold'] },
  preferences: { userPresets: [{ id: 'default', name: 'ACS', style: { bondLength: 1.2 } }], panelPositions: { period: { x: 12, y: 20 } }, gridEnabled: true },
  templates: { userTemplates: [{ id: 'custom-1', name: '乙醇', content: 'mol', created: '2026-01-01T00:00:00Z' }] },
}

class MemoryStorage implements Storage {
  private values = new Map<string, string>()
  get length() { return this.values.size }
  clear() { this.values.clear() }
  getItem(key: string) { return this.values.get(key) ?? null }
  key(index: number) { return [...this.values.keys()][index] ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

describe('1.5.0 存储兼容', () => {
  let storage: MemoryStorage
  beforeEach(() => {
    storage = new MemoryStorage()
    for (const [namespace, value] of Object.entries(samples)) storage.setItem(`moldesign:store:${namespace}`, JSON.stringify(value))
  })

  it('保持 recent-files / preferences / templates 的字段结构', async () => {
    const store = createBrowserStore(storage)
    expect(await store.getRecentFiles()).toEqual(samples['recent-files'].recentFiles)
    expect(await store.getStylePresets()).toEqual(samples.preferences.userPresets)
    expect(await store.getPanelPosition('period')).toEqual(samples.preferences.panelPositions.period)
    expect(await store.getGridEnabled()).toBe(true)
    expect(await store.getUserTemplates()).toEqual(samples.templates.userTemplates)
    expect(await store.getCommandLayout?.()).toEqual(DEFAULT_COMMAND_LAYOUT)
  })

  it('保存命令布局时去重且保留未知 ID 和其他偏好', async () => {
    const store = createBrowserStore(storage)
    await store.setCommandLayout?.(['future.command', 'future.command', 'structure.compute'])
    expect(await store.getCommandLayout?.()).toEqual(['future.command', 'structure.compute'])
    expect(await store.getStylePresets()).toEqual(samples.preferences.userPresets)
  })

  it('更新时保留同命名空间的其他字段', async () => {
    const store = createBrowserStore(storage)
    await store.setGridEnabled(false)
    expect(await store.getStylePresets()).toEqual(samples.preferences.userPresets)
    await store.clearRecentFiles()
    expect(await store.getRecentFiles()).toEqual([])
  })
  it.each(['{', '42', '[]', '{"userPresets":false}'])('预设数据不可读时拒绝写入并保全原始记录 %s', async (raw) => {
    const key = 'moldesign:store:preferences'
    storage.setItem(key, raw)
    const store = createBrowserStore(storage)
    await expect(store.getStylePresets()).rejects.toThrow()
    await expect(store.setStylePresets([])).rejects.toThrow()
    await expect(store.setGridEnabled(false)).rejects.toThrow()
    expect(storage.getItem(key)).toBe(raw)
  })

  it('临时读取失败不覆盖默认预设，重试后可追加', async () => {
    const store = createBrowserStore(storage)
    const read = vi.spyOn(storage, 'getItem').mockImplementation(() => { throw new Error('unavailable') })
    const write = vi.spyOn(storage, 'setItem')
    await expect(store.getStylePresets()).rejects.toThrow('unavailable')
    await expect(store.setStylePresets([])).rejects.toThrow('unavailable')
    expect(write).not.toHaveBeenCalled()
    read.mockRestore()
    const presets = await store.getStylePresets()
    await store.setStylePresets([...presets, { ...presets[0], id: 'second', name: 'B' }])
    expect((await store.getStylePresets()).map(({ id }) => id)).toEqual(['default', 'second'])
    expect(await store.getGridEnabled()).toBe(true)
  })

})
