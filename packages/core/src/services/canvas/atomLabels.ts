import { Elements, Generics } from '../../ketcher'

const elementLabels = new Set<string>(Elements.getAll().map((element) => element.label))

function collectGenericsLabels(value: unknown, output: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectGenericsLabels(item, output)
    return
  }
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if (typeof record.label === 'string' && record.label.length > 0) output.add(record.label)
  for (const item of Object.values(record)) collectGenericsLabels(item, output)
}

const genericLabels = new Set<string>()
collectGenericsLabels(Generics, genericLabels)

export type AtomLabelKind = 'element' | 'generic' | 'custom'

/** 三层判定：周期表元素 / 上游 Generics 缩写 / 自定义显示标签。 */
export function classifyAtomLabel(label: string): AtomLabelKind {
  const trimmed = label.trim()
  if (elementLabels.has(trimmed)) return 'element'
  if (genericLabels.has(trimmed)) return 'generic'
  return 'custom'
}

/** 供单测与提示文案使用。 */
export function isElementLabel(label: string): boolean {
  return elementLabels.has(label.trim())
}

export function isGenericLabel(label: string): boolean {
  return genericLabels.has(label.trim())
}

// Neutral, singly bonded terminal groups that need only one heavy atom. The structure
// engine supplies the hydrogens from valence; never store e.g. "OH" as a pseudoatom.
const terminalSymbols: Readonly<Record<string, string>> = {
  CH3: 'C', H3C: 'C', Me: 'C', OH: 'O', HO: 'O', NH2: 'N', H2N: 'N', SH: 'S', HS: 'S',
}

export function terminalAtomSymbol(value: string): string | undefined {
  const normalized = value.trim().replace(/[₀-₉]/g, digit => String(digit.charCodeAt(0) - '₀'.charCodeAt(0)))
  return Object.hasOwn(terminalSymbols, normalized) ? terminalSymbols[normalized] : undefined
}
