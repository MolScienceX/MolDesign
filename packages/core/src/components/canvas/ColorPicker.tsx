import { useMemo, useState } from 'react'

interface Hsv { h: number; s: number; v: number }

function hexToHsv(hex: string): Hsv {
  const value = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const h = delta === 0 ? 0 : max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : delta / max, v: max }
}

function hsvToHex({ h, s, v }: Hsv): string {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return `#${[r, g, b].map((channel) => Math.round((channel + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [hsv, setHsv] = useState(() => hexToHsv(value))
  const [hex, setHex] = useState(value.toUpperCase())
  const hueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 })
  const update = (next: Hsv) => {
    setHsv(next)
    const nextHex = hsvToHex(next)
    setHex(nextHex)
    onChange(nextHex)
  }
  const updatePoint = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.buttons !== 1 && event.type !== 'pointerdown') return
    const bounds = event.currentTarget.getBoundingClientRect()
    update({
      ...hsv,
      s: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      v: Math.max(0, Math.min(1, 1 - (event.clientY - bounds.top) / bounds.height)),
    })
  }
  return (
    <div className="advanced-color-picker">
      <div
        className="color-sv-board"
        data-testid="color-board"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueHex})` }}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); updatePoint(event) }}
        onPointerMove={updatePoint}
      >
        <span style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <input className="color-hue-slider" aria-label="色相" type="range" min="0" max="359" value={Math.round(hsv.h)} onChange={(event) => update({ ...hsv, h: Number(event.target.value) })} />
      <div className="color-value-row">
        <span className="color-current" style={{ background: hex }} />
        <input aria-label="颜色十六进制" value={hex} onChange={(event) => {
          const next = event.target.value
          setHex(next)
          if (/^#[0-9a-f]{6}$/i.test(next)) {
            setHsv(hexToHsv(next))
            onChange(next.toUpperCase())
          }
        }} />
      </div>
      <div className="color-swatches">
        {['#222222', '#AE0B2A', '#E2001A', '#F28C28', '#C6A000', '#16803A', '#1A73E8', '#6A3D9A', '#8B4513', '#FFFFFF', '#FFCDD2', '#BBDEFB', '#C8E6C9', '#FFF9C4', '#E1BEE7', '#D7CCC8'].map((item) => (
          <button type="button" key={item} aria-label={`颜色 ${item}`} style={{ background: item }} onClick={() => update(hexToHsv(item))} />
        ))}
      </div>
    </div>
  )
}
