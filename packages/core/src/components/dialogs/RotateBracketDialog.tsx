import { useMemo, useState } from 'react'
import { documentService } from '../../services/document/documentService'
import { normalizeAngle } from '../../services/document/graphics'

/** 括号自定义角度：绝对角（度），提交后替换该括号的 angle。 */
export function RotateBracketDialog({ bracketId, onClose }: { bracketId: string; onClose: () => void }) {
  const bracket = useMemo(() => documentService.getBrackets().find((item) => item.id === bracketId), [bracketId])
  const [angle, setAngle] = useState(() => Math.round(bracket?.angle ?? 0))

  const apply = () => {
    if (!bracket) return
    const value = normalizeAngle(Number.isFinite(angle) ? angle : 0)
    documentService.updateBracket({ ...bracket, angle: value }, '旋转括号')
    onClose()
  }

  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="simple-dialog" role="dialog" aria-modal="true" aria-label="括号旋转角度">
        <header><strong>括号旋转角度</strong><button type="button" aria-label="关闭" onClick={onClose}>×</button></header>
        {bracket ? (
          <div className="format-field">
            <label>
              角度（度）
              <input
                type="number"
                min="0"
                max="359"
                step="1"
                value={angle}
                data-testid="bracket-angle-input"
                onChange={(event) => setAngle(Number(event.target.value))}
              />
            </label>
            <p>0 表示不旋转；输入会归一化到 0–359。</p>
          </div>
        ) : (
          <p className="dialog-error" role="alert">括号已不存在，可能已被删除。</p>
        )}
        <footer>
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" className="primary" data-testid="bracket-angle-apply" disabled={!bracket} onClick={apply}>应用</button>
        </footer>
      </section>
    </div>
  )
}
