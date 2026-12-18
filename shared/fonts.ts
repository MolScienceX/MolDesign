export interface FontChoice {
  label: string
  value: string
}

export const FONT_CHOICES: FontChoice[] = [
  { label: 'Arial', value: 'Arial' },
  { label: 'Times New Roman', value: 'Times New Roman' },
  { label: 'Georgia', value: 'Georgia' },
  { label: 'Verdana', value: 'Verdana' },
  { label: 'Courier New', value: 'Courier New' },
  { label: 'Trebuchet MS', value: 'Trebuchet MS' },
  { label: 'Garamond', value: 'Garamond' },
  { label: 'Consolas', value: 'Consolas' },
  { label: '微软雅黑', value: 'Microsoft YaHei' },
  { label: '宋体', value: 'SimSun' },
  { label: '黑体', value: 'SimHei' },
  { label: '仿宋', value: 'FangSong' },
  { label: '楷体', value: 'KaiTi' },
]

const serifFonts = new Set(['Times New Roman', 'Georgia', 'Garamond', 'SimSun', 'FangSong', 'KaiTi'])

export function fontWithFallback(font: string): string {
  return `'${font}', '${serifFonts.has(font) ? 'Noto Serif' : 'Noto Sans'}', ${serifFonts.has(font) ? 'serif' : 'sans-serif'}`
}
