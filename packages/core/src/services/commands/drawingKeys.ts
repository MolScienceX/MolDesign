import { sessionLocale } from '../../../../../shared/i18n'

export type DrawingScope = 'canvas' | 'atom' | 'bond'
export type DrawingKeys = Record<string, string>
export interface DrawingBinding {
  id: string
  scope: DrawingScope
  action: string
  key: string
  zh: string
  en: string
}

type Row = [string, string, string, string?]
function rows(scope: DrawingScope, items: Row[]): DrawingBinding[] {
  return items.flatMap(([action, keys, zh, en]) => keys.split(' ').map((key, index) => ({
    id: [scope, action, index].join('.'), scope, action, key, zh, en: en ?? zh,
  })))
}

const labels: Row[] = [
  ['O','o q','OH'], ['OMe','O','OMe'], ['N','n w','NH₂'], ['NO2','N','NO₂'], ['S','s','SH'],
  ['Si','S','SiH₃'], ['P','p','PH₂'], ['phenyl','P','Ph'], ['F','f','F'], ['CF3','F','CF₃'],
  ['Cl','l C','Cl'], ['Li','L','Li'], ['Br','b','Br'], ['B','B','BH₂'], ['H','h','H'],
  ['Cbz','H','Cbz'], ['Boc','y','Boc'], ['Fmoc','Q','Fmoc'], ['C','m c','CH₃'],
  ['MgBr','M','MgBr'], ['I','i','I'], ['D','d','D'], ['Ac','A','Ac'], ['Et','e','Et'],
  ['CO2Me','E','CO₂Me'], ['N3','Z','N₃'],
]
const ring = (n: number, key: string): Row => ['ring' + n, key, n + ' 元环', n + '-membered ring']
const select: Row = ['grab','g','选中当前对象','Select target']
export const drawingBindings = [
  ...rows('canvas', [
    ['bond.single','x 1','单键','Single bond'], ['bond.chain','X','链工具','Chain'],
    ['reaction.arrow','e','反应箭头','Reaction arrow'], ['template.benzene','j a','苯环','Benzene'],
    ['template.cyclopentadiene','J','环戊二烯','Cyclopentadiene'],
    ['draw.text','t','文本','Text'], ['bracket.square','T','方括号','Brackets'],
    ['template.experimental','g','实验模板','Experimental templates'],
    ['bond.double','2','双键','Double bond'], ['bond.triple','3','三键','Triple bond'],
    ['template.cyclopropane','v','环丙烷','Cyclopropane'], ['template.cyclobutane','4','环丁烷','Cyclobutane'],
    ['template.cyclopentane','5','环戊烷','Cyclopentane'], ['template.cyclohexane','6','环己烷','Cyclohexane'],
    ['template.cycloheptane','7','环庚烷','Cycloheptane'], ['template.cyclooctane','8','环辛烷','Cyclooctane'],
    ['eraser','','橡皮擦','Eraser'], ['select:rectangle','','矩形选择','Marquee'],
    ['tools.templates','','模板库','Templates'], ['bond.up','','实楔键','Solid wedge'],
    ['bond.down','','虚楔键','Hashed wedge'], ['bond.bold','','加粗键','Bold bond'],
    ['reaction.plus','','反应加号','Reaction plus'], ['tools.periodic','','元素周期表','Periodic table'],
    ['structure.nmrH1','','¹H 预测','¹H prediction'], ['structure.nmrC13','','¹³C 预测','¹³C prediction'],
  ]),
  ...rows('atom', [
    ['extend','1','延伸单键','Extend single bond'], ['vertical','0','竖直单键','Vertical bond'],
    ['carbonyl','2','羰基或乙酰基','Carbonyl or acetyl'], ['benzene','3 a','连接苯环','Attach benzene'],
    ['up','4','延伸实楔键','Extend solid wedge'], ['down','5','延伸虚楔键','Extend hashed wedge'],
    ring(6,'6'), ring(5,'7'), ['double','8','延伸双键','Extend double bond'],
    ['branch','9','异丙基','Isopropyl'], ['triple','z','延伸三键','Extend triple bond'],
    ring(3,'v'),ring(4,'u'),['sulfone','k','甲基磺酰基','Methylsulfonyl'],['tert','K','叔丁基','tert-Butyl'],
    ['label','Enter','编辑标签','Edit label'], ['positive','+','增加电荷','Increase charge'],
    ['negative','-','降低电荷','Decrease charge'], select, ...labels,
  ]),
  ...rows('bond', [
    ['single','1','单键','Single bond'], ['double','2','双键','Double bond'], ['triple','3','三键','Triple bond'],
    ['up','w','实楔键','Solid wedge'], ['down','h W','虚楔键','Hashed wedge'],
    ['either','y','波浪键','Wavy bond'], ['bold','b','加粗键','Toggle bold'],
    ['benzene','a','并合苯环','Fuse benzene'], ['diene','z','并合环戊二烯','Fuse cyclopentadiene'],
    ring(3,'v'), ring(4,'4'), ring(5,'5'), ring(6,'6'), ring(7,'7'), ring(8,'8'),
    ['chair','9','椅式环己烷','Chair'], ['chairFlip','0','反向椅式','Reverse chair'], select,
  ]),
]

export function drawingLabel(binding: DrawingBinding) {
  return sessionLocale() === 'en' ? binding.en : binding.zh
}

export function drawingKey(event: KeyboardEvent): string | null {
  if (event.ctrlKey || event.altKey || event.metaKey) return null
  if (/^Key[A-Z]$/.test(event.code)) return event.shiftKey ? event.code[3] : event.code[3].toLowerCase()
  if (event.code === 'Equal' && event.shiftKey || event.code === 'NumpadAdd') return '+'
  if (event.shiftKey) return null
  if (/^(Digit|Numpad)\d$/.test(event.code)) return event.code.slice(-1)
  if (event.code === 'Minus' || event.code === 'NumpadSubtract') return '-'
  if (event.code === 'Enter' || event.code === 'NumpadEnter') return 'Enter'
  return null
}

export const keyName = (key: string) => /^[A-Z]$/.test(key) ? 'Shift+' + key : key.toUpperCase() === 'ENTER' ? 'Enter' : key.toUpperCase()
export const defaultKeys = Object.fromEntries(drawingBindings.map(row => [row.id, row.key]))
const storageKey = 'moldesign:drawing-keys:v1'

export function validateDrawingKeys(keys: DrawingKeys) {
  const occupied = new Set<string>()
  for (const { id, scope } of drawingBindings) {
    const key = keys[id]
    if (key === '') continue
    if (typeof key !== 'string' || !/^(?:[a-zA-Z0-9+-]|Enter)$/.test(key) || (key === 'Enter' && scope !== 'atom')) return false
    const token = scope + ':' + key
    if (occupied.has(token)) return false
    occupied.add(token)
  }
  return true
}

function load(): DrawingKeys {
  try {
    const choices = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    const keys = { ...defaultKeys, ...choices }
    if (validateDrawingKeys(keys)) return keys
  } catch { /* Storage is optional in private browsing. */ }
  return { ...defaultKeys }
}

let current = load()
export const drawingKeys = () => ({ ...current })
export function saveDrawingKeys(keys: DrawingKeys) {
  if (!validateDrawingKeys(keys)) throw new Error('Invalid drawing shortcuts')
  const entries = drawingBindings.filter(row => keys[row.id] !== row.key).map(row => [row.id, keys[row.id]])
  localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries)))
  current = { ...keys }
}

export function drawingAction(scope: DrawingScope, key: string | null) {
  return key ? drawingBindings.find(row => row.scope === scope && current[row.id] === key)?.action : undefined
}
