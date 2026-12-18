import type { TemplateRecord } from './templates'

interface AtomSpec {
  label: string
  x: number
  y: number
}

function groupKet(id: string, atoms: AtomSpec[], bonds: Array<{ type: number; atoms: [number, number] }>): string {
  return JSON.stringify({
    root: { nodes: [{ $ref: 'mol0' }] },
    mol0: {
      type: 'molecule',
      atoms: atoms.map((atom) => ({ label: atom.label, location: [atom.x, atom.y, 0] })),
      bonds: bonds.map((bond) => ({ type: bond.type, atoms: bond.atoms })),
      sgroups: [{ type: 'SUP', atoms: atoms.map((_, index) => index), name: id, expanded: false, id: 0 }],
    },
  })
}

function ring(count: number): AtomSpec[] {
  return Array.from({ length: count }, (_, index) => ({
    label: 'C',
    x: -Math.cos(index * Math.PI * 2 / count) * 1.5,
    y: Math.sin(index * Math.PI * 2 / count) * 1.5,
  }))
}

export const functionalGroupTemplates: TemplateRecord[] = [
  {
    id: 'group-me', name: '甲基 Me', builtIn: true, created: '', group: 'Functional Groups',
    content: groupKet('Me', [{ label: 'C', x: 0, y: 0 }], []),
  },
  {
    id: 'group-et', name: '乙基 Et', builtIn: true, created: '', group: 'Functional Groups',
    content: groupKet('Et', [{ label: 'C', x: 0, y: 0 }, { label: 'C', x: 1.2, y: 0 }], [{ type: 1, atoms: [0, 1] }]),
  },
  {
    id: 'group-ph', name: '苯基 Ph', builtIn: true, created: '', group: 'Functional Groups',
    content: groupKet('Ph', ring(6), Array.from({ length: 6 }, (_, index) => ({ type: 4, atoms: [index, (index + 1) % 6] as [number, number] }))),
  },
]
