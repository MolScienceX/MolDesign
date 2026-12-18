import { useEffect, useRef } from 'react'
import { convertRenderOptions, KetSerializer, RenderStruct } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'

/**
 * 转化结构的跟随预览：只在鼠标旁渲染一份只读结构，不写入画布或历史。
 * 点击画布时由 App 在模型坐标插入独立片段，Esc 取消。
 */
export function ImportPlacementPreview({ ket, onPlace, onCancel }: {
  ket: string
  onPlace: (event: PointerEvent) => void
  onCancel: () => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const placeRef = useRef(onPlace)
  const cancelRef = useRef(onCancel)
  placeRef.current = onPlace
  cancelRef.current = onCancel

  useEffect(() => {
    const box = boxRef.current
    const host = hostRef.current
    if (!box || !host) return
    try {
      const struct = new KetSerializer().deserialize(ket)
      const merged = { ...editorService.getOptions(), autoScale: true, cachePrefix: `import-preview-${Date.now()}`, needCache: false }
      const options = convertRenderOptions(merged as unknown as Parameters<typeof convertRenderOptions>[0]) as unknown as Record<string, unknown>
      RenderStruct.render(host, struct, {
        ...options,
        bondSpace: options.bondSpacingInPx ?? options.bondSpace,
        stereoBond: options.stereoBondWidthInPx ?? options.stereoBond,
        hashSpacing: options.hashSpacingInPx ?? options.hashSpacing,
        lineWidth: options.bondThicknessInPx,
        lineattr: { ...(options.lineattr as Record<string, unknown>), 'stroke-width': options.bondThicknessInPx },
      } as unknown as Parameters<typeof RenderStruct.render>[2])
    } catch {
      // 预览失败不阻止放置；真正插入时会给出错误。
    }

    const move = (event: PointerEvent) => {
      box.style.left = `${event.clientX + 14}px`
      box.style.top = `${event.clientY + 14}px`
    }
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return
      const target = event.target as Element
      if (!target.closest('.canvas-region')) {
        cancelRef.current()
        return
      }
      if (target.closest('.text-format-tools, .atom-label-editor, .command-zones')) {
        cancelRef.current()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      placeRef.current(event)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancelRef.current()
    }
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key, true)
      host.replaceChildren()
    }
  }, [ket])

  return (
    <div className="import-placement-preview" ref={boxRef} data-testid="import-placement-preview">
      <div className="import-placement-structure" ref={hostRef} aria-hidden />
      <span>点击画布放置，Esc 取消</span>
    </div>
  )
}
