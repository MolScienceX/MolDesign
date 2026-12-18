import { describe, expect, it, vi } from 'vitest'
import {
  attachReadonlyResultWindowUpdateSite,
  createReadonlyResultWindowRegistry,
  readonlyResultWindows,
} from '../../shells/electron/main/readonlyResultWindows'

describe('只读结果窗登记表（B7-09B）', () => {
  it('按 更新服务的同签名回调登记并注销，注销只执行一次', () => {
    const unregister = vi.fn()
    const registrar = vi.fn((_windowId: number) => unregister)
    const registry = createReadonlyResultWindowRegistry(registrar)

    registry.register(41)
    expect(registrar).toHaveBeenCalledWith(41)
    expect(registry.has(41)).toBe(true)
    expect(registry.ids()).toEqual([41])

    registry.release(41)
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(registry.has(41)).toBe(false)
    registry.release(41)
    expect(unregister).toHaveBeenCalledTimes(1)
  })

  it('重复登记同一窗口只回调一次', () => {
    const registrar = vi.fn(() => vi.fn())
    const registry = createReadonlyResultWindowRegistry(registrar)
    registry.register(7)
    registry.register(7)
    expect(registrar).toHaveBeenCalledTimes(1)
    expect(registry.ids()).toEqual([7])
  })

  it('更新能力不可用时结果窗仍可登记和注销', () => {
    const registry = createReadonlyResultWindowRegistry()
    expect(() => registry.register(9)).not.toThrow()
    expect(registry.has(9)).toBe(true)
    expect(() => registry.release(9)).not.toThrow()
    expect(registry.has(9)).toBe(false)
  })

  it('登记方抛错不阻止窗口登记与关闭', () => {
    const registry = createReadonlyResultWindowRegistry(() => { throw new Error('更新站点未就绪') })
    expect(() => registry.register(11)).not.toThrow()
    expect(registry.has(11)).toBe(true)
    expect(() => registry.release(11)).not.toThrow()
    expect(registry.has(11)).toBe(false)
  })

  it('组合树可用同签名更新站点接上登记表', () => {
    const events: string[] = []
    attachReadonlyResultWindowUpdateSite({
      registerReadonlyResultWindow(windowId: number) {
        events.push(`register:${windowId}`)
        return () => events.push(`unregister:${windowId}`)
      },
    })
    readonlyResultWindows.register(51)
    readonlyResultWindows.release(51)
    expect(events).toEqual(['register:51', 'unregister:51'])
    expect(readonlyResultWindows.ids()).toEqual([])
    // 还原为空登记，避免影响同进程内其他用例。
    readonlyResultWindows.setRegistrar(null)
  })
})
