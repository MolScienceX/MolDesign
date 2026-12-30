/**
 * hoseEngine.ts —— OCL 分子处理与 HOSE 码生成（对 openchemlib-extended 的薄封装）
 *
 * 为什么用 openchemlib-extended 而不是新版 openchemlib：
 * 本地数据库（data/*.hose.json，源自 NMRShiftDB）的 HOSE 键串是由
 * 老版 OpenChemLib 的 HoseCode 实现生成的，编码格式（含环闭合、立体标记的
 * 字符序列）只能由同一实现复现。新版 openchemlib-utils 生成的 HOSE 码
 * 带有额外后缀，与数据库键不匹配（已实测验证）。
 *
 * 该包为纯 JS、BSD-3-Clause 许可、无网络调用，符合"纯本地"要求。
 */

// @ts-ignore —— openchemlib-extended 无官方类型声明
import OCLE from 'openchemlib-extended';

export interface HoseGroup {
  /** 原子元素符号（'H' | 'C' | ...） */
  atomLabel: string;
  /** 化学等价原子序号（0-based，基于本函数输出的 displayMolfile 原子顺序） */
  atomIndices: number[];
  /** OCL 非对映异位 ID（等价原子的规范标识） */
  oclID: string;
  /** 1..5 层球的 HOSE 码，下标 0 对应 1 层 */
  hose: string[];
  /** 是否活泼氢（连在 O/N/S/Se/卤素上的 H） */
  labile: boolean;
  /** 1H 时：该氢所连重原子的序号；非氢为 undefined */
  attachedTo?: number;
}

export interface HoseEngineResult {
  /** 展示用 molfile（V2000）：1H 模式已显式加氢，13C 模式已去除氢 */
  displayMolfile: string;
  groups: HoseGroup[];
}

const LABILE_ANCHORS = new Set(['O', 'N', 'S', 'F', 'Cl', 'Br', 'I', 'Se']);
const MAX_SPHERE = 5;

/**
 * 解析结构并生成所有原子的分组 HOSE 码。
 * @param structure molfile（V2000/V3000）或 SMILES
 * @param mode '1H' 时显式加氢并对氢生成 HOSE；'13C' 时去氢，仅对碳生成
 */
export function buildHoseGroups(
  structure: string,
  mode: '1H' | '13C',
): HoseEngineResult {
  const { Molecule, Util } = OCLE;
  let mol: any;
  try {
    if (structure.split(/[\r\n]+/).length > 2) {
      mol = Molecule.fromMolfile(structure);
      const normalized = mol.getIDCodeAndCoordinates();
      mol = Molecule.fromIDCode(normalized.idCode, normalized.coordinates);
    } else {
      mol = Molecule.fromSmiles(structure);
    }
  } catch {
    // OCL 抛出的错误消息是内部格式（如 "Class$S13: SmilesParser: ..."），
    // 对最终用户不可读，统一包装为带上下文的语义错误
    throw new Error(
      `结构解析失败（${mode} 预测）：输入既不是有效的 molfile 也不是有效的 SMILES`,
    );
  }
  if (!mol || mol.getAllAtoms() === 0) {
    throw new Error(
      `结构解析失败（${mode} 预测）：未能从输入构建出任何原子，请检查结构是否为空或格式是否正确`,
    );
  }

  mol.normalizeAmbiguousBonds();
  if (mode === '1H') {
    mol.addImplicitHydrogens();
  } else {
    mol.removeExplicitHydrogens();
  }

  // 活泼氢检测：先看每个 H 直接相连的重原子元素
  mol.ensureHelperArrays(Molecule.cHelperNeighbours);
  const labileByAtom = new Map<number, boolean>();
  const attachedToByAtom = new Map<number, number>();
  if (mode === '1H') {
    for (let i = 0; i < mol.getAllAtoms(); i++) {
      if (mol.getAtomLabel(i) !== 'H') continue;
      const nConn = mol.getConnAtoms(i);
      if (nConn === 0) continue;
      const anchor = mol.getConnAtom(i, 0);
      attachedToByAtom.set(i, anchor);
      if (LABILE_ANCHORS.has(mol.getAtomLabel(anchor))) {
        labileByAtom.set(i, true);
      }
    }
  }

  const diaIDs: any[] = mol.getGroupedDiastereotopicAtomIDs();
  const groups: HoseGroup[] = [];
  for (const d of diaIDs) {
    if (mode === '1H' && d.atomLabel !== 'H') continue;
    if (mode === '13C' && d.atomLabel !== 'C') continue;
    const hose: string[] = Util.getHoseCodesFromDiastereotopicID(d.oclID, {
      maxSphereSize: MAX_SPHERE,
      type: 0,
    });
    const atoms: number[] = d.atoms;
    groups.push({
      atomLabel: d.atomLabel,
      atomIndices: atoms,
      oclID: d.oclID,
      hose,
      labile: atoms.some((a: number) => labileByAtom.get(a)),
      attachedTo:
        mode === '1H' && atoms.length > 0
          ? attachedToByAtom.get(atoms[0])
          : undefined,
    });
  }

  return { displayMolfile: mol.toMolfile(), groups };
}
