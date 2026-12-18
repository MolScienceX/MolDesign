import { MAX_MEMBER_BYTES, MAX_TOTAL_BYTES, MAX_MEMBERS, MAX_MANIFEST_BYTES, MOLD_MIMETYPE, MOLD_FORMAT_VERSION, MOLD_FORMAT, type MoldMeta, type MoldManifest, parseManifest, isRecord } from './manifest'
import { readPluginData, validatePluginData, type MoldPluginData } from './pluginData'
import { verifyMoleculeBindings } from './structureBinding'
export { MOLD_MIMETYPE, MOLD_FORMAT, MOLD_FORMAT_VERSION, type MoldMeta, type MoldMember, type MoldManifest } from './manifest'
import { sha256Hex } from './sha256'
export { sha256Hex } from './sha256'
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { isChargeScale, type DocumentStyle, type DocumentStyleKey } from '../../../../../../shared/preferences'
import type { AtomLabelRun, ColorOverrideMap, HighlightData } from '../../../ketcher/editorAdapter'
import { normalizeAngle, type BracketObject, type PlateLane, type PlateObject, type PlateSpot, normalizeEquipment, type EquipmentKind, type EquipmentObject } from '../graphics'

const FIXED_MTIME = new Date(1980, 0, 1, 0, 0, 0)
const README = `MolDesign 分子结构文档（.mold）/ MolDesign Molecular Document (.mold)

本文件是一个 ZIP 容器 / This file is a ZIP container:
- content.ket        完整可编辑画布（Ketcher KET，JSON）/ full editable canvas
- structure.mol      化学结构（MOL V3000，可被 ChemDraw/RDKit 等打开）
  或 reaction.rxn    反应结构（RXN V3000）/ chemical structure payload
- styling.json       可选本体改色、加粗键和高亮 / optional colors, bold bonds and highlights
- graphics.json      可选括号、色谱板及化学器材 / optional brackets, TLC plates and equipment
- previews/          预览图 / preview images
- manifest.json      元数据与完整性校验 / metadata and sha256 checksums

取走结构：解压本文件，用任意化学软件打开 structure.mol 或 reaction.rxn。
To extract: unzip and open structure.mol / reaction.rxn with any chemistry software.

损坏抢救：若 content.ket 损坏，structure.mol / reaction.rxn 仍可还原分子结构（文本、图形、版面将丢失）。
Salvage: if content.ket is corrupt, the payload still recovers the molecules.

格式规范见 MolDesign 仓库 FORMAT-MOLD.md / Format spec: FORMAT-MOLD.md, formatVersion 2
`

export interface ParsedMoldContainer {
  ket: string
  manifest: MoldManifest
  warnings: string[]
  pluginData: MoldPluginData[]
  recoveryCopy: boolean
  style?: DocumentStyle
  styling?: ColorOverrideMap
  highlights?: HighlightData[]
  brackets?: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
}

const extractedMembers = new Set([
  'mimetype',
  'manifest.json',
  'README.txt',
  'content.ket',
  'structure.mol',
  'reaction.rxn',
  'styling.json',
  'graphics.json',
  'previews/preview.svg',
])

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

function hasValidKet(bytes: Uint8Array): boolean {
  try {
    const value: unknown = JSON.parse(decodeText(bytes))
    return isRecord(value) && isRecord(value.root) && Array.isArray(value.root.nodes)
  } catch {
    return false
  }
}

export function sniffMoldFile(bytes: Uint8Array): 'container' | 'legacy-ket' {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
    bytes[2] === 0x03 && bytes[3] === 0x04
    ? 'container'
    : 'legacy-ket'
}

function readAtomLabelRuns(value: unknown): AtomLabelRun[] | undefined {
  if (!Array.isArray(value)) return undefined
  const runs = value.slice(0, 64).flatMap((item): AtomLabelRun[] => {
    if (!isRecord(item)) return []
    const start = item.start
    const end = item.end
    if (!Number.isInteger(start) || !Number.isInteger(end) || (start as number) < 0 || (end as number) <= (start as number) || (end as number) > 512) return []
    return [{
      start: start as number,
      end: end as number,
      ...(typeof item.fontFamily === 'string' && /^[a-zA-Z][a-zA-Z 0-9-]{0,63}$/.test(item.fontFamily) && { fontFamily: item.fontFamily }),
      ...(typeof item.fontSize === 'number' && item.fontSize >= 6 && item.fontSize <= 96 && { fontSize: item.fontSize }),
      ...(item.bold === true && { bold: true }),
      ...(item.italic === true && { italic: true }),
      ...(item.underline === true && { underline: true }),
      ...(item.superscript === true && { superscript: true }),
      ...(item.subscript === true && { subscript: true }),
      ...(typeof item.color === 'string' && /^#[a-f\d]{6}$/i.test(item.color) && { color: item.color }),
    }]
  })
  return runs.length ? runs : undefined
}

function markAppearance(style: Record<string, unknown>, kind: 'charge' | 'radical' | 'lonePair') {
  const scale = style[kind + 'Scale']
  const offset = style[kind + 'Offset']
  return {
    ...(isChargeScale(scale) && { [kind + 'Scale']: scale }),
    ...(isRecord(offset) && typeof offset.x === 'number' && typeof offset.y === 'number' &&
      Number.isFinite(offset.x) && Number.isFinite(offset.y) &&
      Math.max(Math.abs(offset.x), Math.abs(offset.y)) <= 100 &&
      { [kind + 'Offset']: { x: offset.x, y: offset.y } }),
  }
}

function readStyling(
  files: Record<string, Uint8Array>,
  invalidMembers: Set<string>,
  warnings: string[],
): { overrides: ColorOverrideMap; highlights: HighlightData[] } | undefined {
  const bytes = files['styling.json']
  if (!bytes || invalidMembers.has('styling.json')) return undefined
  try {
    const value: unknown = JSON.parse(decodeText(bytes))
    if (!isRecord(value) || (value.version !== 1 && value.version !== 2) || !Array.isArray(value.colorOverrides)) {
      throw new Error('invalid styling')
    }
    const first: unknown = value.colorOverrides[0]
    if (!isRecord(first) || typeof first.mol !== 'string' ||
        !isRecord(first.atoms) || !isRecord(first.bonds) ||
        !Object.values(first.atoms).every((color) => typeof color === 'string') ||
        !Object.values(first.bonds).every((color) => typeof color === 'string')) {
      throw new Error('invalid styling')
    }
    const highlights = (Array.isArray(value.highlights) ? value.highlights : [])
      .filter((item): item is Record<string, unknown> => isRecord(item))
      .filter((item) => typeof item.color === 'string')
      .map((item): HighlightData => ({
        atoms: Array.isArray(item.atoms) ? item.atoms.filter((id): id is number => typeof id === 'number') : undefined,
        bonds: Array.isArray(item.bonds) ? item.bonds.filter((id): id is number => typeof id === 'number') : undefined,
        color: item.color as string,
        kind: item.kind === 'ring' ? 'ring' : 'glow',
      }))
    return {
      overrides: {
        mol: first.mol,
        atoms: { ...first.atoms } as Record<number, string>,
        bonds: { ...first.bonds } as Record<number, string>,
        ...(isRecord(first.atomLabels) && {
          atomLabels: Object.fromEntries(Object.entries(first.atomLabels).flatMap(([id, style]) => {
            if (!/^\d+$/.test(id) || !isRecord(style)) return []
            const runs = readAtomLabelRuns(style.runs)
            return [[id, {
              ...(typeof style.fontFamily === 'string' && /^[a-zA-Z][a-zA-Z 0-9-]{0,63}$/.test(style.fontFamily) && { fontFamily: style.fontFamily }),
              ...(style.underline === true && { underline: true }),
              ...(typeof style.color === 'string' && /^#[a-f\d]{6}$/i.test(style.color) && { color: style.color }),
              ...(runs && { runs }),
              ...markAppearance(style, 'charge'),
              ...markAppearance(style, 'radical'),
              ...markAppearance(style, 'lonePair'),
              ...(style.chargeCircle === true && { chargeCircle: true }),
              ...(style.lonePair === true && { lonePair: true }),
            }]]
          })),
        }),
        ...(isRecord(first.bondWidths) ? {
          bondWidths: Object.fromEntries(
            Object.entries(first.bondWidths).filter(([, width]) => typeof width === 'number' && width > 0),
          ) as Record<number, number>,
        } : {}),
      },
      highlights,
    }
  } catch {
    warnings.push('styling.json 已损坏，已忽略本体改色')
    return undefined
  }
}

function readGraphics(
  files: Record<string, Uint8Array>,
  invalidMembers: Set<string>,
  warnings: string[],
): { brackets: BracketObject[]; plates: PlateObject[]; equipment: EquipmentObject[] } {
  const bytes = files['graphics.json']
  if (!bytes || invalidMembers.has('graphics.json')) return { brackets: [], plates: [], equipment: [] }
  try {
    const value: unknown = JSON.parse(decodeText(bytes))
    if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.brackets)) {
      throw new Error('invalid graphics')
    }
    const brackets = value.brackets.filter((item): item is BracketObject => isRecord(item) &&
      typeof item.id === 'string' && ['square', 'round', 'curly'].includes(String(item.kind)) &&
      ['x1', 'y1', 'x2', 'y2'].every((key) => typeof item[key] === 'number' && Number.isFinite(item[key])))
      // 可选 angle：缺省/0/非法值都不在读取结果中保留 angle；合法非零值归一化。
      .map((item) => {
        const candidate = item as BracketObject & { angle?: unknown }
        const raw = candidate.angle
        if (raw === undefined) return item
        const { angle: _ignored, ...withoutAngle } = candidate
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
          warnings.push(`括号 ${candidate.id} 的角度无效，已忽略该角度`)
          return withoutAngle
        }
        const angle = normalizeAngle(raw)
        return angle === 0 ? withoutAngle : { ...withoutAngle, angle }
      })
    const plates = (Array.isArray(value.plates) ? value.plates : [])
      .filter((item): item is Record<string, unknown> => isRecord(item) &&
        item.kind === 'tlc' &&
        typeof item.id === 'string' &&
        ['x', 'y', 'width', 'height'].every((key) => typeof item[key] === 'number' && Number.isFinite(item[key])))
      .map((item): PlateObject => {
        const plate: PlateObject = {
          id: item.id as string,
          kind: 'tlc',
          x: item.x as number,
          y: item.y as number,
          width: item.width as number,
          height: item.height as number,
        }
        if (typeof item.columns === 'number' && Number.isFinite(item.columns)) {
          plate.columns = Math.max(1, Math.min(12, Math.round(item.columns)))
        }
        if (Array.isArray(item.lanes)) {
          plate.lanes = item.lanes
            .filter((lane): lane is Record<string, unknown> => isRecord(lane) && typeof lane.id === 'string')
            .map((lane): PlateLane => ({
              id: lane.id as string,
              ...(typeof lane.name === 'string' && lane.name ? { name: lane.name.slice(0, 64) } : {}),
              spots: (Array.isArray(lane.spots) ? lane.spots : [])
                .filter((spot): spot is Record<string, unknown> => isRecord(spot) &&
                  typeof spot.id === 'string' && typeof spot.rf === 'number' && Number.isFinite(spot.rf))
                .map((spot): PlateSpot => ({ id: spot.id as string, rf: Math.max(0, Math.min(1, spot.rf as number)) })),
            }))
        }
        return plate
      })
    const kinds = new Set(['beaker', 'erlenmeyer-flask', 'round-bottom-flask', 'test-tube', 'graduated-cylinder', 'funnel', 'condenser', 'hotplate', 'separatory-funnel', 'dropping-funnel', 'three-neck-flask', 'distillation-head'])
    const equipment = (Array.isArray(value.equipment) ? value.equipment : [])
      .filter((item): item is EquipmentObject => isRecord(item) &&
        typeof item.id === 'string' && kinds.has(String(item.kind)) &&
        ['x', 'y', 'scale'].every((key) => typeof item[key] === 'number' && Number.isFinite(item[key])))
      .map((item) => normalizeEquipment({
        ...(item as EquipmentObject),
        kind: (item as EquipmentObject).kind as EquipmentKind,
      }))
    return { brackets, plates, equipment }
  } catch {
    warnings.push('graphics.json 已损坏，已忽略括号和实验模板图形')
    return { brackets: [], plates: [], equipment: [] }
  }
}

const isBoolean = (value: unknown) => typeof value === 'boolean'
const isPositiveNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0
const isUnit = (value: unknown) => value === 'px' || value === 'cm' || value === 'pt' || value === 'inch'

/**
 * `manifest.extensions.style` 的白名单。键集合与 `shared/preferences.ts` 的 DocumentStyle 一一对应：
 * 该文件新增字段时必须同步本表，否则新样式读不回来。
 */
const DOCUMENT_STYLE_VALIDATORS: Record<string, (value: unknown) => boolean> = {
  bondLength: isPositiveNumber,
  bondLengthUnit: isUnit,
  bondSpacing: isPositiveNumber,
  bondThickness: isPositiveNumber,
  bondThicknessUnit: isUnit,
  stereoBondWidth: isPositiveNumber,
  stereoBondWidthUnit: isUnit,
  hashSpacing: isPositiveNumber,
  hashSpacingUnit: isUnit,
  reactionComponentMarginSize: isPositiveNumber,
  reactionComponentMarginSizeUnit: isUnit,
  imageResolution: (value) => value === '72' || value === '600',
  preset: (value) => value === 'acs-1996' || value === 'custom',
  aromaticCircle: isBoolean,
  carbonExplicitly: isBoolean,
  showCharge: isBoolean,
  chargeScale: isChargeScale,
  lonePairScale: isChargeScale,
  radicalScale: isChargeScale,
  showValence: isBoolean,
  showStereoFlags: isBoolean,
  showValenceWarnings: isBoolean,
  atomColoring: isBoolean,
  font: (value) => typeof value === 'string' && value.length > 0 && value.length < 200,
  fontsz: isPositiveNumber,
  fontszUnit: isUnit,
  fontszsub: isPositiveNumber,
  fontszsubUnit: isUnit,
  rotationStep: (value) => isPositiveNumber(value) && (value as number) <= 360,
} satisfies Record<DocumentStyleKey, (value: unknown) => boolean>

function readStyle(raw: unknown, warnings: string[], officeOptions?: ReadonlySet<string>): DocumentStyle | undefined {
  if (!isRecord(raw)) return undefined
  const style: DocumentStyle = {}
  // Older Office selection copies serialized the entire renderer options object.
  // Only ignore known renderer-only keys in that shape. Still report invalid document fields.
  const legacy = officeOptions && ['microModeScale', 'lineattr', 'zoom'].every(key => Object.hasOwn(raw, key))
  let dropped = 0
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(DOCUMENT_STYLE_VALIDATORS, key)) {
      if (!legacy || !officeOptions.has(key)) dropped += 1
    } else if (DOCUMENT_STYLE_VALIDATORS[key](value)) style[key] = value
    else dropped += 1
  }
  if (dropped > 0) warnings.push(`manifest 中的样式包含 ${dropped} 个无法识别的键或非法取值，已忽略`)
  return Object.keys(style).length > 0 ? style : undefined
}

function presentationFromFiles(
  files: Record<string, Uint8Array>,
  manifest: MoldManifest,
  invalidMembers: Set<string>,
  warnings: string[],
  officeOptions?: ReadonlySet<string>,
) {
  const styling = readStyling(files, invalidMembers, warnings)
  const graphics = readGraphics(files, invalidMembers, warnings)
  return {
    style: readStyle(manifest.extensions.style, warnings, officeOptions),
    styling: styling?.overrides,
    highlights: styling?.highlights,
    brackets: graphics.brackets,
    plates: graphics.plates,
    equipment: graphics.equipment,
  }
}

export function buildMoldContainer(input: {
  ket: string
  payloadFile?: 'structure.mol' | 'reaction.rxn'
  payloadContent?: string
  svg: string
  meta: MoldMeta
  style?: DocumentStyle
  styling?: ColorOverrideMap
  highlights?: HighlightData[]
  brackets?: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
  pluginData?: readonly MoldPluginData[]
}): Uint8Array {
  if (Boolean(input.payloadFile) !== Boolean(input.payloadContent)) {
    throw new Error('通用载荷文件名和内容必须同时提供')
  }
  const plugins = [...(input.pluginData ?? [])].sort((a, b) => a.descriptor.id < b.descriptor.id ? -1 : 1)
  validatePluginData(plugins)
  const formatVersion = MOLD_FORMAT_VERSION
  const readme = plugins.length
    ? README + 'plugins/  插件文档数据，保存时请保留 / Preserve plugin data when saving.\n'
    : README
  const members: Array<{ name: string; data: Uint8Array; metadata?: Record<string, unknown> }> = [
    { name: 'mimetype', data: strToU8(`${MOLD_MIMETYPE}\n`) },
    { name: 'README.txt', data: strToU8(readme) },
    { name: 'content.ket', data: strToU8(input.ket) },
  ]
  if (input.payloadFile && input.payloadContent) {
    members.push({ name: input.payloadFile, data: strToU8(input.payloadContent) })
  }
  if (input.styling && (
    Object.keys(input.styling.atoms).length > 0 ||
    Object.keys(input.styling.bonds).length > 0 ||
    Object.keys(input.styling.atomLabels ?? {}).length > 0 ||
    Object.keys(input.styling.bondWidths ?? {}).length > 0 ||
    (input.highlights?.length ?? 0) > 0
  )) {
    members.push({
      name: 'styling.json',
      data: strToU8(JSON.stringify({
        version: 2,
        colorOverrides: [input.styling],
        highlights: input.highlights ?? [],
      })),
    })
  }
  if ((input.brackets?.length ?? 0) > 0 || (input.plates?.length ?? 0) > 0 || (input.equipment?.length ?? 0) > 0) {
    // 只写非 0 的 angle：0/undefined 不落盘，旧读取器不受影响，也不会无意义地改变文件内容
    const brackets = (input.brackets ?? []).map((bracket) => {
      const angle = normalizeAngle(bracket.angle)
      if (angle === 0) {
        const { angle: _omitted, ...rest } = bracket
        return rest
      }
      return { ...bracket, angle }
    })
    members.push({
      name: 'graphics.json',
      data: strToU8(JSON.stringify({
        version: 1,
        brackets,
        ...((input.plates?.length ?? 0) > 0 ? { plates: input.plates } : {}),
        ...((input.equipment?.length ?? 0) > 0 ? { equipment: (input.equipment ?? []).map((item) => { const angle = normalizeAngle(item.angle); return angle === 0 ? { ...item, angle: undefined } : { ...item, angle } }) } : {}),
      })),
    })
  }
  members.push({ name: 'previews/preview.svg', data: strToU8(input.svg) })
  for (const { descriptor, files, memberMetadata } of plugins) {
    for (const name of [...descriptor.members].sort()) members.push({ name, data: files[name], metadata: memberMetadata?.[name] })
  }
  const total = members.reduce((sum, member) => sum + member.data.length, 0)
  if (members.length + 1 > MAX_MEMBERS || total > MAX_TOTAL_BYTES || members.some(({ data }) => data.length > MAX_MEMBER_BYTES)) {
    throw new Error('文档超出容器成员或大小限制，保存已中止')
  }

  const manifest: MoldManifest = {
    format: MOLD_FORMAT,
    formatVersion,
    document: {
      id: input.meta.documentId,
      created: input.meta.created,
      modified: input.meta.modified ?? new Date().toISOString(),
    },
    generator: {
      app: 'MolDesign',
      version: input.meta.appVersion,
      ketcher: input.meta.ketcherVersion,
    },
    authoritative: 'content.ket',
    ...(input.payloadFile ? {
      payload: {
        file: input.payloadFile,
        format: input.payloadFile === 'structure.mol' ? 'mol-v3000' : 'rxn-v3000',
        lossy: true as const,
        omitted: [...input.meta.omitted],
      },
    } : {}),
    members: members.map((member) => ({
      ...member.metadata,
      name: member.name,
      sha256: sha256Hex(member.data),
      bytes: member.data.length,
    })),
    extensions: {
      ...(input.style ? { style: input.style } : {}),
      plugins: plugins.map(({ descriptor }) => descriptor),
    },
  }

  const manifestBytes = strToU8(JSON.stringify(manifest))
  if (manifestBytes.length > MAX_MANIFEST_BYTES || total + manifestBytes.length > MAX_TOTAL_BYTES) {
    throw new Error('文档清单或总大小超过限制，保存已中止')
  }
  const archive: Zippable = {
    mimetype: [members[0].data, { level: 0, mtime: FIXED_MTIME }],
    'manifest.json': [manifestBytes, { level: 6, mtime: FIXED_MTIME }],
  }
  for (const member of members.slice(1)) {
    archive[member.name] = [member.data, { level: 6, mtime: FIXED_MTIME }]
  }
  const archiveBytes = zipSync(archive, { mtime: FIXED_MTIME })
  const comment = strToU8(`moldesign-mold/${formatVersion}`)
  const result = new Uint8Array(archiveBytes.length + comment.length)
  result.set(archiveBytes)
  result.set(comment, archiveBytes.length)
  new DataView(result.buffer).setUint16(archiveBytes.length - 2, comment.length, true)
  return result
}

export function parseMoldContainer(bytes: Uint8Array, context?: { legacyOfficeOptionKeys: ReadonlySet<string> }): ParsedMoldContainer {
  let files: Record<string, Uint8Array>
  let memberCount = 0
  let totalBytes = 0
  const seen = new Set<string>()
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        memberCount += 1
        if (seen.has(file.name)) throw new Error('容器含有重名成员，无法确定有效数据')
        seen.add(file.name)
        if (memberCount > MAX_MEMBERS) throw new Error('容器成员数量超过 1000 项限制')
        if (file.name.includes('..') || file.name.includes('\\') ||
            file.name.startsWith('/') || /^[a-z]:/i.test(file.name)) {
          throw new Error('文件包含不安全的成员名')
        }
        if (file.originalSize > MAX_MEMBER_BYTES) {
          throw new Error('容器成员超过 64 MiB 大小限制')
        }
        totalBytes += file.originalSize
        if (totalBytes > MAX_TOTAL_BYTES) {
          throw new Error('容器解压后总大小超过 128 MiB 限制')
        }
        return extractedMembers.has(file.name)
      },
    })
  } catch (error) {
    if (error instanceof Error && /[\u3400-\u9fff]/.test(error.message)) throw error
    throw new Error('文件已损坏，无法读取', { cause: error })
  }

  if (!files['manifest.json']) throw new Error('文件已损坏，无法读取')
  const manifest = parseManifest(files['manifest.json'])
  const warnings: string[] = []
  const pluginNames = [...seen].filter((name) => name.startsWith('plugins/'))
  if (pluginNames.length) {
    try {
      Object.assign(files, unzipSync(bytes, { filter: (entry) => entry.name.startsWith('plugins/') }))
    } catch {
      // A broken compressed stream in one plugin must not prevent recovery of the other owners.
      const prefixes = new Set(pluginNames.map((name) => name.split('/').slice(0, 2).join('/') + '/'))
      for (const prefix of prefixes) {
        try {
          Object.assign(files, unzipSync(bytes, { filter: (entry) => entry.name.startsWith(prefix) }))
        } catch { warnings.push(`无法解压插件数据 ${prefix}`) }
      }
    }
  }
  let mimetype: string | undefined
  try {
    mimetype = files.mimetype ? decodeText(files.mimetype).trim() : undefined
  } catch {
    mimetype = undefined
  }
  if (mimetype !== MOLD_MIMETYPE) {
    warnings.push('容器 mimetype 缺失或不符，已按兼容模式打开')
  }

  const invalidMembers = new Set<string>()
  for (const member of manifest.members) {
    const data = files[member.name]
    if (!data || data.length !== member.bytes || sha256Hex(data) !== member.sha256) {
      invalidMembers.add(member.name)
      warnings.push(`成员 ${member.name} 缺失或完整性校验不符`)
    }
  }

  const { pluginData, damaged } = readPluginData(manifest, files, seen, invalidMembers, warnings)
  if (damaged) warnings.push('插件数据受损，请将恢复内容保存为新副本。')
  const authoritative = files['content.ket']
  if (authoritative && !invalidMembers.has('content.ket') && hasValidKet(authoritative)) {
    const ket = decodeText(authoritative)
    const bound = pluginData.filter(({ descriptor }) => descriptor.binding !== undefined)
    const verify = bound.length ? verifyMoleculeBindings(ket) : undefined
    for (const { descriptor } of bound) {
      if (!verify?.(descriptor.binding)) {
        warnings.push(`插件 ${descriptor.id} 的构象与当前结构的对应关系待复核，原数据已保留`)
      }
    }
    return {
      ket,
      manifest,
      warnings,
      pluginData,
      recoveryCopy: damaged,
      ...presentationFromFiles(files, manifest, invalidMembers, warnings, context?.legacyOfficeOptionKeys),
    }
  }

  const payloadFile = manifest.payload?.file ??
    (files['structure.mol'] ? 'structure.mol' : files['reaction.rxn'] ? 'reaction.rxn' : undefined)
  const payload = payloadFile ? files[payloadFile] : undefined
  if (payloadFile && payload && !invalidMembers.has(payloadFile)) {
    try {
      const content = decodeText(payload)
      if (content.length > 0) {
        warnings.push('文档权威内容损坏，已从通用载荷恢复分子结构，文本、图形、版面可能丢失')
        return {
          ket: content,
          manifest,
          warnings,
          pluginData,
          recoveryCopy: true,
          ...presentationFromFiles(files, manifest, invalidMembers, warnings, context?.legacyOfficeOptionKeys),
        }
      }
    } catch {
      warnings.push(`通用载荷 ${payloadFile} 无法解码`)
    }
  }
  throw new Error('文件已损坏，无法读取')
}

export function moldBytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

export function moldBase64ToBytes(content: string): Uint8Array {
  const binary = atob(content)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}
