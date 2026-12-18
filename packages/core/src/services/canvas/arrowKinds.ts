import { message } from '../../../../../shared/i18n'
export type ArrowKindGroup = '单向' | '平衡与双向' | '不平衡' | '机理与其他'

export interface ArrowKind {
  mode: string
  label: string
  group: ArrowKindGroup
  icon: string
}

/**
 * 与 ketcher-core 3.21.0 的 `RxnArrowMode` 一一对应的 18 种反应箭头。
 * mode 值即 `editor.tool('reactionarrow', mode)` 的 opts，也是 KET 里的 `mode` 字段。
 */
export const arrowKinds: ArrowKind[] = [
  { mode: 'open-angle', label: '开放箭头', group: '单向', icon: 'arrow-open-angle' },
  { mode: 'filled-triangle', label: '实心三角箭头', group: '单向', icon: 'arrow-filled-triangle' },
  { mode: 'filled-bow', label: '实心弓尾箭头', group: '单向', icon: 'arrow-filled-bow' },
  { mode: 'dashed-open-angle', label: '虚线开放箭头', group: '单向', icon: 'arrow-dashed-open-angle' },
  { mode: 'equilibrium-open-angle', label: '平衡（开放）', group: '平衡与双向', icon: 'arrow-equilibrium-open-angle' },
  { mode: 'equilibrium-filled-triangle', label: '平衡（实心三角）', group: '平衡与双向', icon: 'arrow-equilibrium-filled-triangle' },
  { mode: 'equilibrium-filled-half-bow', label: '平衡（半弯实心）', group: '平衡与双向', icon: 'arrow-equilibrium-filled-half-bow' },
  { mode: 'both-ends-filled-triangle', label: '双向实心三角', group: '平衡与双向', icon: 'arrow-both-ends-filled-triangle' },
  { mode: 'unbalanced-equilibrium-filled-half-bow', label: '不平衡（半弯实心）', group: '不平衡', icon: 'arrow-unbalanced-equilibrium-filled-half-bow' },
  { mode: 'unbalanced-equilibrium-open-half-angle', label: '不平衡（半箭头开放）', group: '不平衡', icon: 'arrow-unbalanced-equilibrium-open-half-angle' },
  { mode: 'unbalanced-equilibrium-large-filled-half-bow', label: '不平衡（大半弯实心）', group: '不平衡', icon: 'arrow-unbalanced-equilibrium-large-filled-half-bow' },
  { mode: 'unbalanced-equilibrium-filled-half-triangle', label: '不平衡（半实心三角）', group: '不平衡', icon: 'arrow-unbalanced-equilibrium-filled-half-triangle' },
  { mode: 'retrosynthetic', label: '逆合成箭头', group: '机理与其他', icon: 'arrow-retrosynthetic' },
  { mode: 'failed', label: '失败（打叉）', group: '机理与其他', icon: 'arrow-failed' },
  { mode: 'elliptical-arc-arrow-open-angle', label: '弧线开放箭头', group: '机理与其他', icon: 'arrow-elliptical-arc-arrow-open-angle' },
  { mode: 'elliptical-arc-arrow-filled-triangle', label: '弧线实心三角', group: '机理与其他', icon: 'arrow-elliptical-arc-arrow-filled-triangle' },
  { mode: 'elliptical-arc-arrow-filled-bow', label: '弧线实心弯箭头', group: '机理与其他', icon: 'arrow-elliptical-arc-arrow-filled-bow' },
  { mode: 'elliptical-arc-arrow-open-half-angle', label: '弧线开放半箭头', group: '机理与其他', icon: 'arrow-elliptical-arc-arrow-open-half-angle' },
]

export const ARROW_KIND_GROUPS: ArrowKindGroup[] = ['单向', '平衡与双向', '不平衡', '机理与其他']

let activeArrowMode = 'filled-triangle'

export function getActiveArrowMode(): string {
  return activeArrowMode
}

export function setActiveArrowMode(mode: string): void {
  if (!arrowKinds.some((kind) => kind.mode === mode)) return
  activeArrowMode = mode
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('moldesign:tool-change'))
  }
}

export function activeArrowIcon(): string {
  return arrowKinds.find((kind) => kind.mode === activeArrowMode)?.icon ?? 'arrow-filled-triangle'
}

export function arrowKindLabel(mode: string): string {
  const kind = arrowKinds.find((candidate) => candidate.mode === mode)
  return kind ? message(`arrowKind.${kind.mode}`, kind.label) : mode
}
