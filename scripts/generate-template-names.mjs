import { readFileSync, writeFileSync } from 'node:fs'

const templates = JSON.parse(readFileSync('shared/templatesBuiltin.json', 'utf8'))

const sugars = {
  Allose: '阿洛糖', Altrose: '阿卓糖', Arabinose: '阿拉伯糖', Erythrose: '赤藓糖', Erythrulose: '赤藓酮糖',
  Fructose: '果糖', Galactose: '半乳糖', Glucose: '葡萄糖', Gulose: '古洛糖', Idose: '艾杜糖',
  Lyxose: '来苏糖', Mannose: '甘露糖', Psicose: '阿洛酮糖', Ribose: '核糖', Ribulose: '核酮糖',
  Sorbose: '山梨糖', Tagatose: '塔格糖', Talose: '塔罗糖', Threose: '苏糖', Xylose: '木糖', Xylulose: '木酮糖',
}
const amino = {
  Alanine: '丙氨酸', Arginine: '精氨酸', Asparagine: '天冬酰胺', 'Aspartic acid': '天冬氨酸', Cysteine: '半胱氨酸',
  Glutamine: '谷氨酰胺', 'Glutamic acid': '谷氨酸', Glycine: '甘氨酸', Histidine: '组氨酸', Isoleucine: '异亮氨酸',
  Leucine: '亮氨酸', Lysine: '赖氨酸', Methionine: '甲硫氨酸', Phenylalanine: '苯丙氨酸', Proline: '脯氨酸',
  Serine: '丝氨酸', Threonine: '苏氨酸', Tryptophan: '色氨酸', Tyrosine: '酪氨酸', Valine: '缬氨酸',
}
const alkane = {
  pentane: '戊烷', hexane: '己烷', heptane: '庚烷', octane: '辛烷', nonane: '壬烷', decane: '癸烷',
  undecane: '十一烷', dodecane: '十二烷', tridecane: '十三烷', tetradecane: '十四烷',
}
const hetero = {
  Dioxane: '二噁烷', Furan: '呋喃', Imidazole: '咪唑', Indole: '吲哚', Isoquinoline: '异喹啉', Isoxazole: '异噁唑',
  Morpholine: '吗啉', Oxazole: '噁唑', Piperazine: '哌嗪', Piperidine: '哌啶', Purine: '嘌呤', Pyran: '吡喃',
  Pyrazine: '吡嗪', Pyrazol: '吡唑', Pyridazine: '哒嗪', Pyridine: '吡啶', Pyridone: '吡啶酮', Pyrimidine: '嘧啶',
  Pyrole: '吡咯', Pyrone: '吡喃酮', Pyrrolidine: '吡咯烷', Quinoline: '喹啉', Tetrahydrofuran: '四氢呋喃',
  Tetrahydrothiophene: '四氢噻吩', Tetrazole: '四唑', Thiophene: '噻吩', Triazine: '三嗪', Triazole: '三唑',
  '1_2_3-Oxadiazole': '1,2,3-噁二唑',
}
const aromatics = {
  'Cyclopenta-1,3-diene': '环戊-1,3-二烯', '1H-indene': '1H-茚', Naphtalene: '萘', Azulene: '薁',
  'E-Stilbene': 'E-二苯乙烯', 'Z-Stilbene': 'Z-二苯乙烯', Anthracene: '蒽', Phenantrene: '菲', Pyrene: '芘',
  Triphenylene: '三亚苯', Triptycene: '三蝶烯', '14-Annulene': '14-轮烯', '18-Annulene': '18-轮烯',
  Porphyrin: '卟啉', Phthalocyanine: '酞菁', C60: 'C60', C80: 'C80', 'Phenylalanine mustard': '苯丙氨酸氮芥',
}
const bridged = { Adamantane: '金刚烷', Cubane: '立方烷', Prismane: '棱柱烷', Twistane: '扭烷' }
const threeD = {
  'fullerene C60': '富勒烯 C60', adamantane: '金刚烷', cubane: '立方烷', 'ring 6 boat': '环己烷（船式）',
  'ring 6 chair': '环己烷（椅式）', Ferrocene_covalent: '二茂铁（共价）', Ferrocene_haptic: '二茂铁（配位）',
  'bis(benzene)chromium_haptic': '双(苯)铬（配位）', 'bis(benzene)chromium_covalent': '双(苯)铬（共价）',
  Dodecaborate: '十二硼酸根', 'Vitamin B12_dative': '维生素 B12（配位）', 'Vitamin B12_covalent': '维生素 B12（共价）',
  sucrose: '蔗糖', 'Heptamolybdate ion_dative': '七钼酸根（配位）', 'Heptamolybdate ion_covalent': '七钼酸根（共价）',
  C20H20: 'C20H20（正十二面体烷）', 'Tetracobalt dodecacarbonyl_dative': '十二羰基四钴（配位）',
  'Tetracobalt dodecacarbonyl_covalent': '十二羰基四钴（共价）', 'Iron pentacarbonyl_dative': '五羰基铁（配位）',
  'Iron pentacarbonyl_covalent': '五羰基铁（共价）', 'Chlorophyll A_dative': '叶绿素 A（配位）',
  'Chlorophyll A_covalent': '叶绿素 A（共价）',
}

function sugarName(name) {
  const match = /^(alpha|beta)-([DL])-(.+?)(pyranose|furanose)?$/.exec(name)
  if (!match) return null
  const [, stereo, chirality, base, ring] = match
  const prefix = stereo === 'alpha' ? 'α' : 'β'
  const ringName = ring === 'pyranose' ? '吡喃' : ring === 'furanose' ? '呋喃' : ''
  const sugar = sugars[base] ?? sugars[`${base}se`]
  if (!sugar) return null
  return `${prefix}-${chirality}-${ringName}${sugar}`
}

function aminoName(name) {
  if (name === 'GLY-Glycine') return '甘氨酸'
  const match = /^[A-Z]{3}-([DL])-(.+)$/.exec(name)
  if (!match) return null
  const [, chirality, base] = match
  const translated = amino[base]
  if (!translated) return null
  return base === 'Glycine' ? translated : `${chirality}-${translated}`
}

function translate(template) {
  const { name, group } = template
  if (group === 'Rings') {
    if (name === 'Benzene') return '苯'
    if (name === 'Boat') return '船式'
    if (name === 'Chair') return '椅式'
    const chair = /^Chair(\d)$/.exec(name)
    if (chair) return `椅式 ${chair[1]}`
    if (name === 'Cyclopentadiene') return '环戊二烯'
    const ring = /^Ring(\d+)$/.exec(name)
    if (ring) return `${ring[1]} 元环`
  }
  if (group === 'Bicycles') {
    const match = /^Bicyclo\[(\d)-(\d)-(\d)\](\w+)$/.exec(name)
    if (match) {
      const [, a, b, c, suffix] = match
      const alk = alkane[suffix]
      if (alk) return `双环[${a}.${b}.${c}]${alk}`
    }
  }
  if (group === 'Crown Ethers') {
    const match = /^(\d+)-Crown-(\d+)$/.exec(name)
    if (match) return `${match[1]}-冠-${match[2]}`
  }
  if (group === 'Nucleobases') {
    return {
      Adenine: '腺嘌呤', Cytosine: '胞嘧啶', Guanine: '鸟嘌呤', Thymine: '胸腺嘧啶', Uracil: '尿嘧啶',
      Ribose: '核糖', Deoxyribose: '脱氧核糖', 'Ribose monophosphate': '单磷酸核糖',
      'Deoxyribose monophosphate': '单磷酸脱氧核糖', 'Adenosine monophosphate': '单磷酸腺苷（AMP）',
      'Adenosine diphosphate': '二磷酸腺苷（ADP）', 'Adenosine triphosphate': '三磷酸腺苷（ATP）',
    }[name] ?? null
  }
  if (group === 'Heterocyclic Rings') return hetero[name] ?? null
  if (group === 'Aromatics') return aromatics[name] ?? null
  if (group === 'Bridged Polycyclics') return bridged[name] ?? null
  if (group === '3D Templates') return threeD[name] ?? null
  if (group === 'L-Amino Acids' || group === 'D-Amino Acids') return aminoName(name)
  if (group === 'alpha-D-Sugars' || group === 'beta-D-Sugars' || group === 'Sugars') return sugarName(name)
  if (group === 'D-Sugars') {
    const match = /^([DL])-(.+)$/.exec(name)
    if (match && sugars[match[2]]) return `${match[1]}-${sugars[match[2]]}`
  }
  return null
}

const missing = []
const entries = templates.map((template) => {
  const zh = translate(template)
  if (!zh) missing.push(`${template.group} | ${template.id} | ${template.name}`)
  return [template.id, zh ?? template.name]
})
if (missing.length > 0) {
  console.error('缺少中文名：\n' + missing.join('\n'))
  process.exit(1)
}

const lines = entries.map(([id, zh]) => `  ${JSON.stringify(id)}: ${JSON.stringify(zh)},`)
const file = `/**
 * 内置模板中文名（覆盖 shared/templatesBuiltin.json 当前全部 ${entries.length} 个模板）。
 *
 * 命名规则（人工审定的构词法，不是机翻直出）：
 * - 糖类：α/β + D/L + 吡喃糖/呋喃糖 + 母体糖名（如 α-D-吡喃葡萄糖）；
 * - 氨基酸：D/L + 中文惯用名（Glycine 不标手性）；
 * - 双环：双环[a.b.c] + 碳数烷名；冠醚：n-冠-m；环大小：N 元环；
 * - 其余按 IUPAC 中文惯用名（萘/蒽/菲/卟啉/酞菁等）。
 *
 * 新增模板或上游更新时必须同步本表；单测会断言"每个内置模板都有非空中文名"。
 */
export const templateNamesZh: Record<string, string> = {
${lines.join('\n')}
}
`
writeFileSync('shared/templateNamesZh.ts', file)
console.log('wrote', entries.length, 'entries')
