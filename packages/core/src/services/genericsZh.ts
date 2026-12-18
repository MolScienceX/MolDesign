import { sessionLocale } from '../../../../shared/i18n'

const translations: Record<string, string> = {
  'Atom Generics': '原子通配',
  'any atom': '任意原子',
  'Any atom except hydrogen': '任意原子（氢除外）',
  'Any atom, including hydrogen': '任意原子（含氢）',
  'except C or H': '除 C、H 外',
  'Any heteroatom (any atom except C or H)': '任意杂原子（除 C、H 外的原子）',
  'Any atom except C': '除碳外任意原子',
  'any metal': '任意金属',
  'Any metal': '任意金属',
  'Any metal or hydrogen': '任意金属或氢',
  'any halogen': '任意卤素',
  'Any halogen': '任意卤素',
  'Any halogen or hydrogen': '任意卤素或氢',
  'Special Nodes': '特殊节点',
  Proton: '质子（H⁺）',
  Deuterium: '氘（D）',
  Tritium: '氚（T）',
  Pseudoatom: '伪原子',
  'Polymer Bead': '聚合物珠',
  'Group Generics': '基团通配',
  'Any group': '任意基团',
  'Any group or hydrogen': '任意基团或氢',
  'Any group with a ring closure': '可成环的任意基团',
  'Any group with a ring closure or hydrogen': '可成环的任意基团或氢',
  Acyclic: '非环（链状）',
  'Acyclic group': '非环（链状）基团',
  'Acyclic group or hydrogen': '非环基团或氢',
  'Acyclic Carbo': '非环碳基',
  Carbocyclic: '碳系链状基团',
  'Carbocyclic of hydrogen': '碳系链状基团或氢',
  alkynyl: '炔基',
  Alkynyl: '炔基',
  'Alkynyl or hydrogen': '炔基或氢',
  alkyl: '烷基',
  Alkyl: '烷基',
  'Alkyl or hydrogen': '烷基或氢',
  alkenyl: '烯基',
  Alkenyl: '烯基',
  'Alkenyl or hydrogen': '烯基或氢',
  'Acyclic Hetero': '非环杂基',
  Heteroacyclic: '杂原子链状基团',
  'Heterocyclic or hydrogen': '杂环基团或氢',
  Alkoxy: '烷氧基',
  'Alkoxy or hydrogen': '烷氧基或氢',
  Cyclic: '环状',
  'Cyclic group': '环状基团',
  'Cyclic group or hydrogen': '环状基团或氢',
  'no carbon': '不含碳',
  'Cyclic group with no Carbon atoms': '不含碳原子的环状基团',
  'Cyclic group with no Carbon atoms or hydrogen': '不含碳的环状基团或氢',
  'Cyclic Carbo': '碳环基',
  'Carbocyclic derivatives': '碳环衍生物',
  'Carbocyclic derivatives or hydrogen': '碳环衍生物或氢',
  aryl: '芳基',
  'Any aryl group': '任意芳基',
  'Any aryl group or hydrogen': '任意芳基或氢',
  cycloalkyl: '环烷基',
  'Any cycloalkyl group': '任意环烷基',
  'Any cycloalkyl group or hydrogen': '任意环烷基或氢',
  cycloalkenyl: '环烯基',
  'Any cyloalkenyl group': '任意环烯基',
  'Any cyloalkenyl group or hydrogen': '任意环烯基或氢',
  'Cyclic Hetero': '杂环基',
  'Heterocyclic group': '杂环基团',
  'Heterocyclic group or hydrogen': '杂环基团或氢',
  'hetero aryl': '杂芳基',
  'Heteroaryl group': '杂芳基团',
  'Heteroaryl group or hydrogen': '杂芳基团或氢',
}

const warned = new Set<string>()

export function genericZh(text: string): string {
  const translated = translations[text]
  if (translated) return translated
  if (!warned.has(text)) {
    warned.add(text)
    console.warn(`通用原子/基团尚未汉化：${text}`)
  }
  return text
}

/** 英文会话直接使用上游英文名；中文会话沿用现有汉化表。 */
export function genericLabel(text: string): string {
  return sessionLocale() === 'en' ? text : genericZh(text)
}

const elementNames = [
  '氢', '氦', '锂', '铍', '硼', '碳', '氮', '氧', '氟', '氖',
  '钠', '镁', '铝', '硅', '磷', '硫', '氯', '氩', '钾', '钙',
  '钪', '钛', '钒', '铬', '锰', '铁', '钴', '镍', '铜', '锌',
  '镓', '锗', '砷', '硒', '溴', '氪', '铷', '锶', '钇', '锆',
  '铌', '钼', '锝', '钌', '铑', '钯', '银', '镉', '铟', '锡',
  '锑', '碲', '碘', '氙', '铯', '钡', '镧', '铈', '镨', '钕',
  '钷', '钐', '铕', '钆', '铽', '镝', '钬', '铒', '铥', '镱',
  '镥', '铪', '钽', '钨', '铼', '锇', '铱', '铂', '金', '汞',
  '铊', '铅', '铋', '钋', '砹', '氡', '钫', '镭', '锕', '钍',
  '镤', '铀', '镎', '钚', '镅', '锔', '锫', '锎', '锿', '镄',
  '钔', '锘', '铹', '𬬻', '𬭊', '𬭳', '𬭛', '𬭶', '鿏', '𫟼',
  '𬬭', '鿔', '鿭', '𫓧', '镆', '𫟷', '鿬', '鿫',
]

export function elementTitleZh(element: { number: number; label: string; title: string }): string {
  return `${elementNames[element.number - 1] ?? element.title}（${element.label}）`
}

export function elementTitle(element: { number: number; label: string; title: string }): string {
  if (sessionLocale() === 'en') return `${element.title} (${element.label})`
  return elementTitleZh(element)
}
