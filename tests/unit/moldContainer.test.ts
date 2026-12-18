import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MOLD_MIMETYPE,
  buildMoldContainer,
  moldBase64ToBytes,
  moldBytesToBase64,
  parseMoldContainer,
  sha256Hex,
  sniffMoldFile,
  type MoldManifest,
} from '../../packages/core/src/services/document/mold/moldContainer'
import { ACS_1996_DOCUMENT_STYLE } from '../../shared/preferences'

const fixedMtime = new Date(1980, 0, 1)
const validKet = JSON.stringify({ root: { nodes: [{ type: 'molecule', atoms: [{ label: 'C' }] }] } })
const validMol = '\nMolDesign\n\n  0  0  0     0  0            999 V3000\nM  V30 BEGIN CTAB\nM  V30 END CTAB\nM  END\n'
const validSvg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>'
const meta = {
  documentId: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b',
  created: '2026-11-01T12:00:00.000Z',
  appVersion: '0.9.0',
  ketcherVersion: '3.18.0',
  omitted: ['texts'],
}

function container(overrides: Partial<Parameters<typeof buildMoldContainer>[0]> = {}) {
  return buildMoldContainer({
    ket: validKet,
    payloadFile: 'structure.mol',
    payloadContent: validMol,
    svg: validSvg,
    meta,
    ...overrides,
  })
}

function manifestOf(bytes: Uint8Array): MoldManifest {
  return JSON.parse(strFromU8(unzipSync(bytes)['manifest.json'])) as MoldManifest
}

function zipComment(bytes: Uint8Array): string {
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset -= 1) {
    if (bytes[offset] === 0x50 && bytes[offset + 1] === 0x4b && bytes[offset + 2] === 0x05 && bytes[offset + 3] === 0x06) {
      const length = bytes[offset + 20] | (bytes[offset + 21] << 8)
      return strFromU8(bytes.subarray(offset + 22, offset + 22 + length))
    }
  }
  throw new Error('ZIP EOCD not found')
}

function rebuiltManifestArchive(
  bytes: Uint8Array,
  update: (manifest: Record<string, unknown>, files: Record<string, Uint8Array>) => void,
) {
  const files = unzipSync(bytes)
  const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Record<string, unknown>
  update(manifest, files)
  files['manifest.json'] = strToU8(JSON.stringify(manifest))
  return zipSync(files, { mtime: fixedMtime })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('mold container format', () => {
  it('uses standard SHA-256 and preserves binary data through base64', () => {
    expect(sha256Hex(strToU8('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    const bytes = Uint8Array.from([0, 1, 2, 127, 128, 254, 255])
    expect(moldBase64ToBytes(moldBytesToBase64(bytes))).toEqual(bytes)
  })

  it('round-trips authoritative content and all fixed members', () => {
    vi.useFakeTimers()
    vi.setSystemTime('2026-11-03T08:30:00.000Z')
    const bytes = container()
    const parsed = parseMoldContainer(bytes)
    const files = unzipSync(bytes)

    expect(parsed.ket).toBe(validKet)
    expect(parsed.warnings).toEqual([])
    expect(parsed.manifest.document).toEqual({
      id: meta.documentId,
      created: meta.created,
      modified: '2026-11-03T08:30:00.000Z',
    })
    expect(Object.keys(files)).toEqual([
      'mimetype',
      'manifest.json',
      'README.txt',
      'content.ket',
      'structure.mol',
      'previews/preview.svg',
    ])
    expect(strFromU8(files.mimetype)).toBe(`${MOLD_MIMETYPE}\n`)
    expect(strFromU8(files['README.txt'])).toContain('MolDesign Molecular Document')
    expect(strFromU8(files['README.txt'])).toContain('formatVersion 2')
    expect(parsed.manifest.members).toHaveLength(5)
    for (const member of parsed.manifest.members) {
      expect(member.bytes).toBe(files[member.name].length)
      expect(member.sha256).toBe(sha256Hex(files[member.name]))
    }
  })

  it('writes a v2 document and v2 styling without any plugin data', () => {
    const bytes = container({ styling: { mol: 'mol0', atoms: { 0: '#ae0b2a' }, bonds: {}, bondWidths: {} } })
    const parsed = parseMoldContainer(bytes)

    expect(parsed.manifest.formatVersion).toBe(2)
    expect(JSON.parse(strFromU8(unzipSync(bytes)['styling.json'])).version).toBe(2)
    expect(parsed.styling?.atoms).toEqual({ 0: '#ae0b2a' })
    expect(parsed.pluginData).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.recoveryCopy).toBe(false)
  })

  it('reads styling.json version 1 without warnings', () => {
    const bytes = container({ styling: { mol: 'mol0', atoms: { 0: '#ae0b2a' }, bonds: {}, bondWidths: {} } })
    const legacyStyling = rebuiltManifestArchive(bytes, (manifest, files) => {
      const styling = JSON.parse(strFromU8(files['styling.json']))
      const data = strToU8(JSON.stringify({ ...styling, version: 1 }))
      files['styling.json'] = data
      const member = (manifest.members as MoldManifest['members']).find(({ name }) => name === 'styling.json')!
      member.bytes = data.length
      member.sha256 = sha256Hex(data)
    })
    const parsed = parseMoldContainer(legacyStyling)

    expect(parsed.styling?.atoms).toEqual({ 0: '#ae0b2a' })
    expect(parsed.warnings).toEqual([])
  })

  it('preserves glow and ring kinds when styling is saved and reopened', () => {
    const bytes = container({
      styling: { mol: 'mol0', atoms: { 0: '#ae0b2a' }, bonds: {}, bondWidths: { 0: 3.2 } },
      highlights: [
        { bonds: [0], color: '#ff0000', kind: 'glow' },
        { atoms: [0, 1, 2], bonds: [0, 1, 2], color: '#00ff00', kind: 'ring' },
      ],
    })
    expect(parseMoldContainer(bytes).styling?.bondWidths).toEqual({ 0: 3.2 })
    expect(parseMoldContainer(bytes).highlights).toEqual([
      { atoms: undefined, bonds: [0], color: '#ff0000', kind: 'glow' },
      { atoms: [0, 1, 2], bonds: [0, 1, 2], color: '#00ff00', kind: 'ring' },
    ])
  })

  it('persists bold bond widths without other styling', () => {
    const bytes = container({
      styling: { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: { 0: 3.2 } },
    })
    expect(parseMoldContainer(bytes).styling?.bondWidths).toEqual({ 0: 3.2 })
  })

  it('round-trips vector brackets through graphics.json', () => {
    const brackets = [{ id: 'bracket-1', kind: 'square' as const, x1: 1, y1: 2, x2: 4, y2: 6 }]
    const bytes = container({ brackets })
    const parsed = parseMoldContainer(bytes)
    expect(parsed.brackets).toEqual(brackets)
    expect(parsed.manifest.members.map((member) => member.name)).toContain('graphics.json')
  })

  it('drops illegal bracket angle with a warning and keeps legal non-zero angles', () => {
    const base = container({ brackets: [{ id: 'seed', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1 }] })
    const files = unzipSync(base)
    files['graphics.json'] = strToU8(JSON.stringify({
      version: 1,
      brackets: [
        { id: 'ok', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1, angle: 270 },
        { id: 'bad-string', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1, angle: '90' },
        { id: 'bad-nan', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1, angle: 'NaN' },
        { id: 'zero', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1, angle: 0 },
      ],
    }))
    // 重新登记 graphics.json 的完整性，否则会被当成损坏成员整体丢弃
    const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Record<string, unknown>
    const members = manifest.members as Array<{ name: string; sha256: string; bytes: number }>
    const member = members.find((entry) => entry.name === 'graphics.json')
    if (member) {
      member.bytes = (files['graphics.json'] as Uint8Array).length
      member.sha256 = sha256Hex(files['graphics.json'] as Uint8Array)
    }
    files['manifest.json'] = strToU8(JSON.stringify(manifest))

    const parsed = parseMoldContainer(zipSync(files, { mtime: fixedMtime }))
    expect(parsed.brackets).toEqual([
      { id: 'ok', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1, angle: 270 },
      { id: 'bad-string', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1 },
      { id: 'bad-nan', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1 },
      { id: 'zero', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1 },
    ])
    expect(parsed.warnings.some((warning) => warning.includes('角度无效'))).toBe(true)
  })

  it('is deterministic when modified time is fixed and supports payload-free documents', () => {
    vi.useFakeTimers()
    vi.setSystemTime('2026-11-03T08:30:00.000Z')
    const first = container()
    expect(container()).toEqual(first)

    const empty = container({ payloadFile: undefined, payloadContent: undefined })
    expect(unzipSync(empty)['structure.mol']).toBeUndefined()
    expect(manifestOf(empty).payload).toBeUndefined()
  })

  it('writes mimetype first without compression, fixed mtimes and the format comment', () => {
    const bytes = container()
    const nameLength = bytes[26] | (bytes[27] << 8)
    const extraLength = bytes[28] | (bytes[29] << 8)
    expect(strFromU8(bytes.subarray(30, 30 + nameLength))).toBe('mimetype')
    expect(bytes[8] | (bytes[9] << 8)).toBe(0)
    expect(bytes[10] | (bytes[11] << 8)).toBe(0)
    expect(bytes[12] | (bytes[13] << 8)).toBe(33)
    expect(zipComment(bytes)).toBe('moldesign-mold/2')
    expect(30 + nameLength + extraLength).toBeLessThan(bytes.length)

    const files = unzipSync(bytes)
    for (const [name, data] of Object.entries(files)) {
      expect(data.length).toBeGreaterThan(0)
      expect(name).not.toContain('..')
    }
  })

  it('sniffs ZIP containers and legacy KET documents', () => {
    expect(sniffMoldFile(container())).toBe('container')
    expect(sniffMoldFile(strToU8(validKet))).toBe('legacy-ket')
    expect(sniffMoldFile(new Uint8Array([0x50, 0x4b]))).toBe('legacy-ket')
  })

  it('rejects foreign and newer formats with actionable Chinese errors', () => {
    const foreign = rebuiltManifestArchive(container(), (manifest) => { manifest.format = 'other' })
    const newer = rebuiltManifestArchive(container(), (manifest) => { manifest.formatVersion = 3 })
    expect(() => parseMoldContainer(foreign)).toThrow('这不是 MolDesign 文档')
    expect(() => parseMoldContainer(newer)).toThrow('文件由更新版本的 MolDesign 创建，请升级后打开')
  })

  it('warns about a missing mimetype and ignores unknown members and fields', () => {
    const files = unzipSync(container())
    delete files.mimetype
    files['unknown/private.bin'] = Uint8Array.from([1, 2, 3])
    const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Record<string, unknown>
    manifest.futureField = { enabled: true }
    files['manifest.json'] = strToU8(JSON.stringify(manifest))

    const parsed = parseMoldContainer(zipSync(files, { mtime: fixedMtime }))
    expect(parsed.ket).toBe(validKet)
    expect(parsed.warnings).toContain('容器 mimetype 缺失或不符，已按兼容模式打开')
    expect(parsed.manifest).toHaveProperty('futureField')

    const invalidMimetype = unzipSync(container())
    invalidMimetype.mimetype = Uint8Array.from([0xff])
    expect(parseMoldContainer(zipSync(invalidMimetype, { mtime: fixedMtime })).warnings)
      .toContain('容器 mimetype 缺失或不符，已按兼容模式打开')
  })

  it('recovers a molecule from an intact payload when authoritative KET is corrupt', () => {
    const files = unzipSync(container())
    files['content.ket'] = strToU8('{broken')
    const parsed = parseMoldContainer(zipSync(files, { mtime: fixedMtime }))
    expect(parsed.ket).toBe(validMol)
    expect(parsed.warnings).toContain('文档权威内容损坏，已从通用载荷恢复分子结构，文本、图形、版面可能丢失')
    expect(parsed.warnings.some((warning) => warning.includes('content.ket'))).toBe(true)
  })

  it('rejects a document when both authoritative content and payload are corrupt', () => {
    const files = unzipSync(container())
    files['content.ket'] = strToU8('{broken')
    files['structure.mol'] = new Uint8Array()
    expect(() => parseMoldContainer(zipSync(files, { mtime: fixedMtime }))).toThrow('文件已损坏，无法读取')
    expect(() => parseMoldContainer(container().slice(0, 30))).toThrow('文件已损坏，无法读取')
  })

  it('rejects unsafe paths and excessive member counts', () => {
    const unsafe = unzipSync(container())
    unsafe['../escape.txt'] = strToU8('unsafe')
    expect(() => parseMoldContainer(zipSync(unsafe, { mtime: fixedMtime }))).toThrow('文件包含不安全的成员名')

    const excessive: Record<string, Uint8Array> = {}
    for (let index = 0; index < 1001; index += 1) excessive[`unknown/${index}`] = new Uint8Array()
    expect(() => parseMoldContainer(zipSync(excessive))).toThrow('容器成员数量超过 1000 项限制')
  })

  it('enforces manifest and expanded-member size limits', () => {
    const largeManifest = unzipSync(container())
    largeManifest['manifest.json'] = new Uint8Array(1024 * 1024 + 1)
    expect(() => parseMoldContainer(zipSync(largeManifest, { mtime: fixedMtime }))).toThrow('manifest.json 超过 1 MiB 大小限制')

    const largeMember = unzipSync(container())
    largeMember['content.ket'] = new Uint8Array(64 * 1024 * 1024 + 1)
    expect(() => parseMoldContainer(zipSync(largeMember, { mtime: fixedMtime }))).toThrow('容器成员超过 64 MiB 大小限制')
  }, 15000)

  it('validates payload omissions instead of accepting arbitrary manifest values', () => {
    const invalid = rebuiltManifestArchive(container(), (manifest) => {
      ;(manifest.payload as { omitted: string[] }).omitted = ['unexpected']
    })
    expect(() => parseMoldContainer(invalid)).toThrow('文件已损坏，无法读取')
  })

  it('keeps only whitelisted style keys and reports the dropped ones', () => {
    const bytes = unzipSync(container({ style: { showStereoFlags: true } }))
    const manifest = JSON.parse(strFromU8(bytes['manifest.json'])) as Record<string, Record<string, unknown>>
    manifest.extensions = { style: { showStereoFlags: true, evil: 1, showCharge: 'yes' } }
    bytes['manifest.json'] = strToU8(JSON.stringify(manifest))
    const parsed = parseMoldContainer(zipSync(bytes, { mtime: fixedMtime }))
    expect(parsed.style).toEqual({ showStereoFlags: true })
    expect(parsed.warnings).toContain('manifest 中的样式包含 2 个无法识别的键或非法取值，已忽略')
  })

  it('reads back every ACS 1996 style key without warnings', () => {
    const style = { showStereoFlags: false, ...ACS_1996_DOCUMENT_STYLE }
    const parsed = parseMoldContainer(container({ style }))
    expect(parsed.style).toEqual(style)
    expect(parsed.warnings).toEqual([])
  })

  it('rejects out-of-range values for the stereo and resolution style keys', () => {
    const bytes = unzipSync(container({ style: { showStereoFlags: true } }))
    const manifest = JSON.parse(strFromU8(bytes['manifest.json'])) as Record<string, Record<string, unknown>>
    manifest.extensions = { style: { stereoBondWidth: 0, hashSpacingUnit: 'em', imageResolution: 300, reactionComponentMarginSize: 1.6 } }
    bytes['manifest.json'] = strToU8(JSON.stringify(manifest))
    const parsed = parseMoldContainer(zipSync(bytes, { mtime: fixedMtime }))
    expect(parsed.style).toEqual({ reactionComponentMarginSize: 1.6 })
    expect(parsed.warnings).toContain('manifest 中的样式包含 3 个无法识别的键或非法取值，已忽略')
  })

  it('produces identical bytes when the modified timestamp is injected', () => {
    const modified = '2026-11-11T00:00:00.000Z'
    const first = container({ meta: { ...meta, modified } })
    const second = container({ meta: { ...meta, modified } })
    expect(Buffer.compare(Buffer.from(first), Buffer.from(second))).toBe(0)
    expect(manifestOf(first).document.modified).toBe(modified)
  })
})

it('仅有原子标签样式也写入并读回 styling.json', async () => {
  const styling = { mol: 'mol0', atoms: {}, bonds: {}, atomLabels: { 0: { fontFamily: 'Times New Roman', underline: true, color: '#841f78' } } }
  const bytes = await container({ styling })
  expect(unzipSync(bytes)['styling.json']).toBeDefined()
  expect((await parseMoldContainer(bytes)).styling?.atomLabels).toEqual(styling.atomLabels)
})

it('F-048 图稿和单个电荷外观分别往返，无效值不影响原画法', () => {
  const atom = { chargeCircle: true, chargeScale: 75, chargeOffset: { x: 0.2, y: -0.8 } }
  const styling = { mol: 'mol0', atoms: {}, bonds: {}, atomLabels: { 0: atom } }
  const result = parseMoldContainer(container({ style: { chargeScale: 120 }, styling }))
  expect(result.style?.chargeScale).toBe(120)
  expect(result.styling?.atomLabels?.[0]).toEqual(atom)
  const bad = { ...atom, chargeScale: -10, chargeOffset: { x: 1000, y: 0 } }
  const recovered = parseMoldContainer(container({ styling: { ...styling, atomLabels: { 0: bad } } }))
  expect(recovered.styling?.atomLabels?.[0]).toEqual({ chargeCircle: true })
})
