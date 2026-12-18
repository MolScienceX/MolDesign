import { getIconName, Icon, type IconName } from '../../ketcher'

// A common view box keeps the shaft length independent of the width of the menu cell.
function ArrowModeIcon({ mode }: { mode: string }) {
  const arc = mode.startsWith('elliptical-')
  const open = mode.includes('open')
  const unbalanced = mode.startsWith('unbalanced')
  const lower = unbalanced ? 12 : 3
  const right = 50 - lower
  const head = open ? 'M38 4L47 10L38 16' : mode.endsWith('filled-bow')
    ? 'M36 5L47 10L36 15L39 10Z' : 'M37 5L47 10L37 15Z'
  return (
    <svg className="shell-icon" aria-hidden viewBox="0 0 50 20" preserveAspectRatio="xMidYMid meet"
      fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
      {mode.includes('equilibrium') ? <>
        <path d={open ? `M3 7H47l-8 -5 M${right} 13H${lower}l8 5` : `M3 7H47 M${right} 13H${lower}`} />
        {!open && <path stroke="none" fill="currentColor" d={
          mode.endsWith('filled-triangle') ? 'M47 7L38 2V11Z M3 13L12 8V18Z'
            : mode.includes('half-triangle') ? 'M47 7L38 2V7Z M12 13L21 18V13Z'
              : mode.includes('large') ? 'M47 7L34 1L37 7Z M12 13L25 19L22 13Z'
                : `M47 7L38 2L40 7Z M${lower} 13l9 5l-2 -5Z`
        } />}
        {mode === 'equilibrium-open-angle' && <path d="M47 7l-8 4 M3 13l8 -4" />}
      </> : mode === 'retrosynthetic' ? <path d="M3 7H35V2L47 10L35 18V13H3" /> :
        arc ? <>
          <path d="M7 17C12 0 34 0 42 15" />
          <path d={mode.endsWith('open-half-angle') ? 'M42 16L42 7' : open ? 'M33 13L42 16L42 7'
            : mode.endsWith('bow') ? 'M32 13L43 17L42 6L39 12Z' : 'M33 13L43 17L42 6Z'} fill={open ? 'none' : 'currentColor'} />
        </> : <>
          <path d={head} fill={open ? 'none' : 'currentColor'} strokeWidth={open ? 1.65 : 0.7} />
          <path d="M3 10H45" strokeDasharray={mode.startsWith('dashed') ? '4 3' : undefined} />
          {mode.startsWith('both-ends') && <path d="M3 10L13 5V15Z" fill="currentColor" stroke="none" />}
          {mode === 'failed' && <path d="M18 3L31 17M18 17L31 3" />}
        </>}
    </svg>
  )
}

  const aliases: Record<string, IconName> = {
  styles: 'settings',
  check: 'check',
  layout: 'clean',
  compute: 'analyse',
  '3d': 'miew',
}

export function ShellIcon({ name }: { name: string }) {
  if (name === 'template-exp') {
    return (
      <svg aria-hidden className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="4.5" y="2" width="15" height="20" rx="1" />
        <path d="M5 18.5h14M6 5.5h12" strokeDasharray="12 2 2" strokeWidth="1.2" />
        <g fill="currentColor" stroke="none">
          <circle cx="9" cy="9.5" r="1.5" /><circle cx="9" cy="15" r="1.4" /><circle cx="15" cy="12" r="1.6" />
        </g>
      </svg>
    )
  }
  if (name === 'group-me' || name === 'group-et' || name === 'group-ph') {
    const label = { 'group-me': 'Me', 'group-et': 'Et', 'group-ph': 'Ph' }[name]
    return <svg aria-hidden className="shell-icon" viewBox="0 0 24 24"><text x="12" y="17.5" fontSize="15" fontWeight="600" textAnchor="middle" fill="currentColor">{label}</text></svg>
  }
  if (name === 'lone-pair' || name === 'radical') {
    return <svg aria-hidden className="shell-icon" viewBox="0 0 24 24" fill="currentColor"><circle cx={name === 'radical' ? 12 : 8} cy="12" r="2.6" />{name === 'lone-pair' && <circle cx="16" cy="12" r="2.6" />}</svg>
  }
  if (/^charge-(plus|minus)-(circle|radical)$/.test(name)) {
    const radical = name.endsWith('radical')
    const x = radical ? 8.5 : 12
    return (
      <svg aria-hidden className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        {radical ? <circle cx="19" cy="12" r="2.5" stroke="none" fill="currentColor" /> : <circle cx="12" cy="12" r="9" strokeWidth="1.6" />}
        <path d={`M${x - 5.5} 12h11`} />{name.startsWith('charge-plus') && <path d={`M${x} 6.5v11`} />}
      </svg>
    )
  }
  if (name === 'nmr-spectrum') {
    return <svg aria-hidden className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 19h18M5 16h2l2-6 2 6h2l2-11 2 11h3" /></svg>
  }
  if (name === 'convert') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h10a5 5 0 0 1 5 5v1M15 9l4 4 4-4M20 17H10a5 5 0 0 1-5-5v-1M9 15l-4-4-4 4" transform="translate(1 0) scale(.92 1)" /></svg>
  }
  if (name === 'image') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="15.5" cy="8.5" r="1.5" /><path d="m4 17 5-5 4 4 2-2 5 5" /></svg>
  }
  if (name === 'transform-rotate') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="8" width="10" height="10" rx="1" /><path d="M4 12a8 8 0 0 1 13-6M17 3v4h-4M20 13a8 8 0 0 1-13 6M7 20v-4h4" /></svg>
  }
  if (name === 'feedback') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16v12H9l-5 4Z" /><path d="M8 9h8M8 12h5" /></svg>
  }
  if (name === 'color') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 3a9 9 0 0 0 0 18c1.5 0 2.2-1 1.5-2.2-.8-1.4.1-2.8 1.8-2.8H17a4 4 0 0 0 4-4c0-5-4-9-9-9Z" /><circle cx="7.5" cy="10" r="1" fill="currentColor" /><circle cx="10" cy="6.8" r="1" fill="currentColor" /><circle cx="14" cy="7" r="1" fill="currentColor" /></svg>
  }
  if (name === 'bond-bold') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round"><path d="M3 20 21 4" /></svg>
  }
  if (name.startsWith('bracket-')) {
    const kind = name.slice(8)
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d={kind === 'square' ? 'M9 4H5v16h4M15 4h4v16h-4' : kind === 'round' ? 'M10 4Q4 12 10 20M14 4q6 8 0 16' : 'M10 4Q5 7 8 12q-3 5 2 8M14 4q5 3 2 8 3 5-2 8'} /></svg>
  }
  if (name === 'grid') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="3" width="18" height="18" /><path d="M9 3v18M15 3v18M3 9h18M3 15h18" /></svg>
  }
  if (name === 'fit') {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /><path d="M3 3l6 6M21 3l-6 6M3 21l6-6M21 21l-6-6" /></svg>
  }
  const arrangementPaths: Record<string, string[]> = {
    'align-left': ['M4 3v18', 'M8 6h12v4H8z', 'M8 14h8v4H8z'],
    'align-center': ['M12 3v18', 'M6 6h12v4H6z', 'M8 14h8v4H8z'],
    'align-right': ['M20 3v18', 'M4 6h12v4H4z', 'M8 14h8v4H8z'],
    'align-top': ['M3 4h18', 'M6 8v12h4V8z', 'M14 8v8h4V8z'],
    'align-middle': ['M3 12h18', 'M6 6v12h4V6z', 'M14 8v8h4V8z'],
    'align-bottom': ['M3 20h18', 'M6 4v12h4V4z', 'M14 8v8h4V8z'],
    'distribute-horizontal': ['M4 5v10M12 5v10M20 5v10', 'M3 20h18M6 17l-3 3 3 3M18 17l3 3-3 3'],
    'distribute-vertical': ['M5 4h10M5 12h10M5 20h10', 'M20 3v18M17 6l3-3 3 3M17 18l3 3 3-3'],
  }
  if (name.startsWith('arrow-')) {
    return <ArrowModeIcon mode={name.slice(6)} />
  }
  if (arrangementPaths[name]) {
    return <svg className="shell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{arrangementPaths[name].map((path) => <path key={path} d={path} />)}</svg>
  }
  const iconName = aliases[name] ?? getIconName(name) ?? 'not-found'
  return <Icon name={iconName} className="shell-icon" />
}
