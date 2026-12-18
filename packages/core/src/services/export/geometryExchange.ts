import type { Conformer, CalculationInput, GeometryExportInput, GeometryExportResult, MolecularSource } from '../../../../plugin-sdk/src/geometry'
import type { GeometryExporterContribution } from '../../../../plugin-sdk/src/manifest'
import { createMoleculeBinding, requireCurrentMolecule } from '../document/mold/structureBinding'
import { isRecord } from '../document/mold/manifest'
import type { PluginDataDescriptor } from '../document/mold/pluginData'
import type { DocumentFiles } from '../../platform/documents'

// KET also accepts query labels such as A and R. A calculation source needs explicit elements.
const elements = new Set((
  'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
  'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu ' +
  'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'
).split(' '))

/** Produces structured-cloneable data without sending the whole canvas to a view. */
export function molecularSource(ket: string, moleculeRef: string, atomIds: string[]): MolecularSource {
  const binding = createMoleculeBinding(ket, moleculeRef, atomIds)
  if (!binding) throw new Error('无法确认目标分子和原子映射')
  const canvas: unknown = JSON.parse(ket)
  const molecule = isRecord(canvas) ? canvas[moleculeRef] : undefined
  if (!isRecord(molecule) || !Array.isArray(molecule.atoms)) throw new Error('无法读取目标分子')
  const atoms = molecule.atoms.map((atom: unknown, i: number): MolecularSource['atoms'][number] => {
    if (!isRecord(atom)) throw new Error('无法读取原子')
    const point = atom.location
    if (typeof atom.label !== 'string' || !elements.has(atom.label) || !Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
        !Number.isSafeInteger(atom.charge ?? 0) || (atom.isotope !== undefined && !Number.isSafeInteger(atom.isotope))) {
      throw new Error('当前三维接口需要带元素和二维坐标的普通原子')
    }
    return { id: atomIds[i], element: atom.label, xy: [point[0], point[1]], formalCharge: Number(atom.charge ?? 0),
      ...(atom.isotope !== undefined ? { isotope: Number(atom.isotope) } : {}) }
  })
  const edges = molecule.bonds ?? []
  if (!Array.isArray(edges)) throw new Error('无法读取化学键')
  const bonds = edges.map((bond: unknown): MolecularSource['bonds'][number] => {
    if (!isRecord(bond) || !Array.isArray(bond.atoms) || bond.atoms.length !== 2 || !bond.atoms.every((i) => Number.isInteger(i) && i >= 0 && i < atoms.length) ||
        ![1, 2, 3, 4].some((type) => type === bond.type) || (bond.stereo !== undefined && !Number.isInteger(bond.stereo))) throw new Error('三维接口不支持该化学键')
    return { from: atomIds[bond.atoms[0]], to: atomIds[bond.atoms[1]], order: Number(bond.type),
      ...(bond.stereo !== undefined ? { stereo: Number(bond.stereo) } : {}) }
  })
  return { binding, atoms, bonds }
}

export function prepareGeometryExport(ket: string, descriptor: PluginDataDescriptor, conformer: Conformer, calculation: CalculationInput): GeometryExportInput {
  requireCurrentMolecule(ket, descriptor)
  const binding = descriptor.binding
  if (!isRecord(binding) || typeof binding.moleculeRef !== 'string' || !Array.isArray(binding.atomIds)) throw new Error('缺少分子绑定')
  const source = molecularSource(ket, binding.moleculeRef, binding.atomIds)
  const origin = conformer.binding
  if (!origin || origin.algorithm !== source.binding.algorithm || origin.moleculeRef !== source.binding.moleculeRef ||
      origin.sha256 !== source.binding.sha256 || !Array.isArray(origin.atomIds) || origin.atomIds.length !== source.binding.atomIds.length ||
      !origin.atomIds.every((id, i) => id === source.binding.atomIds[i])) throw new Error('构象与当前分子的原子映射不一致')
  const missing = new Set(source.binding.atomIds)
  if (typeof conformer.id !== 'string' || !conformer.id.trim() || !['angstrom', 'bohr'].includes(conformer.unit) || !Array.isArray(conformer.coordinates) ||
      !conformer.coordinates.every((atom) => missing.delete(atom.atomId) && Array.isArray(atom.xyz) &&
        atom.xyz.length === 3 && [atom.xyz[0], atom.xyz[1], atom.xyz[2]].every(Number.isFinite)) || missing.size ||
      (calculation.method !== undefined && typeof calculation.method !== 'string') ||
      (calculation.basis !== undefined && typeof calculation.basis !== 'string') ||
      !Number.isSafeInteger(calculation.charge) || !Number.isSafeInteger(calculation.multiplicity) || calculation.multiplicity < 1) {
    throw new Error('请核对构象的全部原子、坐标单位、电荷与自旋多重度')
  }
  return { source, conformer: structuredClone(conformer), calculation: structuredClone(calculation) }
}

/** Host owns the destination. Recheck the originating tab/revision after the picker returns. */
export async function writeGeometryExport(files: Pick<DocumentFiles, 'chooseTarget' | 'write'>, exporter: GeometryExporterContribution,
  name: string, result: GeometryExportResult, current: () => boolean): Promise<boolean> {
  if (!current()) return false
  const { text } = result
  if (typeof text !== 'string' || !text.trim()) throw new Error('导出器返回了空或无效的文本')
  const filters = exporter.extensions.map((extension) => ({ name: exporter.title, extensions: [extension] }))
  const target = await files.chooseTarget(name, filters, 'append')
  if (!target || !current()) return false
  await files.write(target.ref, { content: text })
  return true
}
