import { useEffect, useState } from 'react'
import { editorService } from '../ketcher/editorService'

export interface RenderViewport {
  zoom: number
  minX: number
  minY: number
  offsetX: number
  offsetY: number
  scale: number
  width: number
  height: number
}

const initialViewport: RenderViewport = {
  zoom: 1, minX: 0, minY: 0, offsetX: 0, offsetY: 0, scale: 40, width: 0, height: 0,
}

const IDLE_MS = 300
const INTERACTION_EVENTS = ['pointerdown', 'pointermove', 'wheel', 'touchmove'] as const

/**
 * 读取 Ketcher 真实渲染视口，供网格、括号、错误标记和缩放读数共用。
 *
 * 1.6 及以前用常驻 requestAnimationFrame 每帧轮询，空闲时也持续读取布局、占用主线程。
 * 现在改为事件驱动：只有交互窗口期（指针/滚轮/触摸/缩放点击/键盘）才按帧读取，
 * 静默 300ms 后停表；尺寸变化由 ResizeObserver 兜底。
 */
export function useRenderViewport(activeTabId?: string, editorReady = true): RenderViewport {
  const [viewport, setViewport] = useState(initialViewport)

  useEffect(() => {
    if (!editorReady) return
    let frame = 0
    let idleTimer = 0
    let observer: ResizeObserver | null = null
    let area: Element | null = null
    let detach: (() => void) | null = null

    const readViewport = () => {
      const render = editorService.get()?.editor.render
      if (!render) return
      const bounds = render.clientArea.getBoundingClientRect()
      const next: RenderViewport = {
        zoom: render.options.zoom,
        minX: render.viewBox.minX,
        minY: render.viewBox.minY,
        offsetX: render.options.offset.x,
        offsetY: render.options.offset.y,
        scale: render.options.microModeScale,
        width: bounds.width,
        height: bounds.height,
      }
      setViewport((current) => equalViewport(next, current) ? current : next)
    }

    const startPolling = () => {
      window.clearTimeout(idleTimer)
      if (frame) return
      const tick = () => {
        readViewport()
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    }

    const stopSoon = () => {
      window.clearTimeout(idleTimer)
      idleTimer = window.setTimeout(() => {
        if (frame) cancelAnimationFrame(frame)
        frame = 0
      }, IDLE_MS)
    }

    const poke = () => {
      startPolling()
      stopSoon()
    }

    const attach = () => {
      const clientArea = editorService.get()?.editor.render.clientArea as Element | undefined
      if (!clientArea) return false
      area = clientArea
      observer = new ResizeObserver(poke)
      observer.observe(clientArea)
      INTERACTION_EVENTS.forEach((type) => clientArea.addEventListener(type, poke, { passive: true }))
      // 缩放按钮/快捷键不产生画布指针事件，用窗口级交互把读数带起来。
      window.addEventListener('pointerdown', poke, true)
      window.addEventListener('keydown', poke, true)
      detach = () => {
        INTERACTION_EVENTS.forEach((type) => clientArea.removeEventListener(type, poke))
        window.removeEventListener('pointerdown', poke, true)
        window.removeEventListener('keydown', poke, true)
        observer?.disconnect()
        observer = null
        area = null
      }
      return true
    }

    const onVisibility = () => {
      if (document.hidden) {
        if (frame) cancelAnimationFrame(frame)
        frame = 0
      }
    }

    document.addEventListener('visibilitychange', onVisibility)
    attach()
    readViewport()

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      detach?.()
      window.clearTimeout(idleTimer)
      if (frame) cancelAnimationFrame(frame)
      frame = 0
    }
  }, [activeTabId, editorReady])

  return viewport
}

function equalViewport(a: RenderViewport, b: RenderViewport): boolean {
  return (Object.keys(a) as Array<keyof RenderViewport>).every((key) => Math.abs(a[key] - b[key]) < 0.0001)
}
