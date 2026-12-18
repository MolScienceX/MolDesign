import { getOptionsWithConvertedUnits } from 'ketcher-core'
import { nominalRenderOptions } from '../../../../shared/preferences'

/** 引擎从这些带单位的键换算出对应的像素值；某一项按标称值给出时去掉它的来源键，RenderStruct 就不会再换算一遍。 */
const UNIT_KEYS: Record<string, string[]> = {
  microModeScale: ['bondLength', 'bondLengthUnit'],
  bondThicknessInPx: ['bondThickness', 'bondThicknessUnit'],
  fontszInPx: ['fontsz', 'fontszUnit'],
  fontszsubInPx: ['fontszsub', 'fontszsubUnit'],
}

// upstream-assumption: A-07
export function convertRenderOptions(options: Record<string, unknown>) {
  const converted = getOptionsWithConvertedUnits(options as unknown as Parameters<typeof getOptionsWithConvertedUnits>[0])
  const nominal = nominalRenderOptions(options)
  const result = { ...converted, ...nominal } as Record<string, unknown>
  for (const key of Object.keys(nominal).flatMap((name) => UNIT_KEYS[name] ?? [])) delete result[key]
  return result as unknown as typeof converted
}
