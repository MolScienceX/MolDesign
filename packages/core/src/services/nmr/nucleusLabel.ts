/** 核种显示名：1H→¹H、13C→¹³C；未知核种原样返回。 */
export function nucleusLabel(nucleus: string): string {
  if (nucleus === '1H') return '¹H'
  if (nucleus === '13C') return '¹³C'
  return nucleus
}
