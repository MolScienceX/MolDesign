const symbolGroups: Array<{ title: string; symbols: string[] }> = [
  { title: '希腊字母', symbols: ['α', 'β', 'γ', 'δ', 'Δ', 'ε', 'θ', 'λ', 'μ', 'π', 'σ', 'φ', 'ω', 'Ω'] },
  { title: '运算与关系', symbols: ['±', '×', '÷', '≈', '≠', '≤', '≥', '∞', '°', '‰', '·'] },
  { title: '箭头', symbols: ['←', '→', '↔', '⇒', '↥'] },
  { title: '其他', symbols: ['Å', '℃', '℉', '‡', '§'] },
]

export function SymbolPanel({ onInsert }: { onInsert: (symbol: string) => void }) {
  return (
    <div className="symbol-panel" data-testid="symbol-panel" role="dialog" aria-label="化学符号" onMouseDown={(event) => event.preventDefault()}>
      {symbolGroups.map((group) => (
        <section key={group.title}>
          <strong>{group.title}</strong>
          <div>{group.symbols.map((symbol) => <button type="button" key={symbol} data-symbol={symbol} title={`插入 ${symbol}`} onClick={() => onInsert(symbol)}>{symbol}</button>)}</div>
        </section>
      ))}
    </div>
  )
}
