const rules: Array<[RegExp, (match: RegExpMatchArray) => string]> = [
  [/Structure contains atoms with unusual valence:\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 个化合价异常的原子`],
  [/Structure contains (?:radical atoms|radicals):\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 个自由基原子`],
  [/Structure contains pseudoatoms:\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 个伪原子`],
  [/Structure contains query features:\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 个查询特征`],
  [/Structure contains overlapping atoms:\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 处原子重叠`],
  [/Structure contains overlapping bonds:\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 处化学键重叠`],
  [/Structure contains R-?groups:\s*\((\d+)\)/i, (match) => `结构包含 ${match[1]} 个 R 基团`],
  [/(?:stereo|stereo centers).*?\((\d+)\)/i, (match) => `结构包含 ${match[1]} 个未指定构型的立体中心`],
  [/chiral(?:\s+flag)?/i, () => '结构含有手性标记相关问题'],
  [/3D coordinates/i, () => '结构包含 3D 坐标'],
  [/R-?group/i, () => '结构包含需要人工核对的 R 基团定义'],
]

const warned = new Set<string>()

export function structureCheckZh(message: string): string {
  for (const [pattern, translate] of rules) {
    const match = message.match(pattern)
    if (match) return translate(match)
  }
  if (!warned.has(message)) {
    warned.add(message)
    console.warn(`结构检查消息尚未汉化：${message}`)
  }
  return message
}
