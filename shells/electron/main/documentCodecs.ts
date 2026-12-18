import { gunzipSync, inflateRawSync } from 'node:zlib'

const MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024
const MAX_ARCHIVE_ENTRIES = 128

type JsonObject = Record<string, unknown>

function asObject(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('KDX 文档包含无效对象')
  }
  return value as JsonObject
}

function readUInt16(buffer: Buffer, offset: number): number {
  if (offset < 0 || offset + 2 > buffer.length) throw new Error('KDX ZIP 结构不完整')
  return buffer.readUInt16LE(offset)
}

function readUInt32(buffer: Buffer, offset: number): number {
  if (offset < 0 || offset + 4 > buffer.length) throw new Error('KDX ZIP 结构不完整')
  return buffer.readUInt32LE(offset)
}

const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return crc >>> 0
})

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

function endOfCentralDirectory(buffer: Buffer): number {
  const firstCandidate = Math.max(0, buffer.length - 65_557)
  for (let offset = buffer.length - 22; offset >= firstCandidate; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset
  }
  throw new Error('KDX 不是有效的 ZIP 文档')
}

function readZipEntry(buffer: Buffer, requestedName: string): Buffer {
  const eocd = endOfCentralDirectory(buffer)
  const entryCount = readUInt16(buffer, eocd + 10)
  if (entryCount > MAX_ARCHIVE_ENTRIES) throw new Error('KDX 包含过多条目')
  if (
    readUInt16(buffer, eocd + 4) !== 0 ||
    readUInt16(buffer, eocd + 6) !== 0 ||
    readUInt16(buffer, eocd + 8) !== entryCount
  ) {
    throw new Error('不支持多卷或 ZIP64 KDX 文档')
  }

  let centralOffset = readUInt32(buffer, eocd + 16)
  for (let index = 0; index < entryCount; index += 1) {
    if (readUInt32(buffer, centralOffset) !== 0x02014b50) {
      throw new Error('KDX ZIP 中央目录损坏')
    }
    const flags = readUInt16(buffer, centralOffset + 8)
    const method = readUInt16(buffer, centralOffset + 10)
    const expectedCrc = readUInt32(buffer, centralOffset + 16)
    const compressedSize = readUInt32(buffer, centralOffset + 20)
    const uncompressedSize = readUInt32(buffer, centralOffset + 24)
    const nameLength = readUInt16(buffer, centralOffset + 28)
    const extraLength = readUInt16(buffer, centralOffset + 30)
    const commentLength = readUInt16(buffer, centralOffset + 32)
    const localOffset = readUInt32(buffer, centralOffset + 42)
    const name = buffer.toString('utf8', centralOffset + 46, centralOffset + 46 + nameLength)
    centralOffset += 46 + nameLength + extraLength + commentLength
    if (name !== requestedName) continue
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) {
      throw new Error('KDX 使用加密或不支持的压缩方式')
    }
    if (uncompressedSize > MAX_DECOMPRESSED_BYTES) throw new Error('KDX 展开内容超过 64 MiB')
    if (readUInt32(buffer, localOffset) !== 0x04034b50) throw new Error('KDX ZIP 本地头损坏')
    const dataOffset =
      localOffset + 30 + readUInt16(buffer, localOffset + 26) + readUInt16(buffer, localOffset + 28)
    if (dataOffset + compressedSize > buffer.length) throw new Error('KDX 压缩内容不完整')
    const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize)
    const content = method === 0
      ? compressed
      : inflateRawSync(compressed, { maxOutputLength: MAX_DECOMPRESSED_BYTES })
    if (content.length !== uncompressedSize || crc32(content) !== expectedCrc) {
      throw new Error('KDX 内容校验失败')
    }
    return content
  }
  throw new Error(`KDX 缺少 ${requestedName} 条目`)
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`KDX ${name} 不是有效数值`)
  }
  return value
}

export function decodeKdx(buffer: Buffer): string {
  const protocol = asObject(JSON.parse(readZipEntry(buffer, 'protocol').toString('utf8')))
  const atoms: Array<Record<string, unknown>> = []
  const bonds: Array<Record<string, unknown>> = []
  const atomIndexes = new Map<string, number>()
  const elements: unknown[] = Array.isArray(protocol.elements) ? [...protocol.elements] : []

  while (elements.length > 0) {
    const element = asObject(elements.shift())
    const id = element.id
    if (Array.isArray(element.subs)) elements.unshift(...element.subs)
    if (Array.isArray(element.expandSups) && element.expandSups.length > 0) {
      throw new Error('暂不支持含扩展取代基的 KDX 文档')
    }
    if (id === 'fragment') continue
    const prop = asObject(element.prop)
    const relations = Array.isArray(element.rels) ? element.rels : []
    if (id === 'node') {
      const key = String(element.kid ?? '')
      const atomType = typeof prop.type === 'string' ? prop.type : 'C'
      const label = typeof prop.label === 'string' && prop.label ? prop.label : atomType
      if (!/^(?:[A-Z][a-z]?|\*)$/.test(label)) {
        throw new Error(`暂不支持 KDX 原子标签：${label}`)
      }
      const point = asObject(prop.point)
      const atom: Record<string, unknown> = {
        label,
        location: [
          finiteNumber(point.x, '原子 X 坐标'),
          -finiteNumber(point.y, '原子 Y 坐标'),
          finiteNumber(point.z ?? 0, '原子 Z 坐标'),
        ],
      }
      if (typeof prop.charge === 'number') atom.charge = prop.charge
      if (typeof prop.isotope === 'number') atom.isotope = prop.isotope
      atomIndexes.set(key, atoms.length)
      atoms.push(atom)
      continue
    }
    if (id === 'bond') {
      const bondType = prop.type
      if (typeof bondType !== 'number' || ![1, 2, 3, 4].includes(bondType)) {
        throw new Error('暂不支持该 KDX 化学键类型')
      }
      bonds.push({ type: bondType, relations })
      continue
    }
    throw new Error(`暂不支持 KDX 对象：${String(id)}`)
  }
  if (atoms.length === 0) throw new Error('KDX 中没有可读取的分子结构')

  const normalizedBonds = bonds.map((bond) => {
    const relations = bond.relations as unknown[]
    const begin = atomIndexes.get(String(relations[0] ?? ''))
    const end = atomIndexes.get(String(relations[1] ?? ''))
    if (begin === undefined || end === undefined || begin === end) {
      throw new Error('KDX 化学键引用无效')
    }
    return { type: bond.type, atoms: [begin, end] }
  })
  return JSON.stringify({
    root: { nodes: [{ $ref: 'mol0' }] },
    mol0: { type: 'molecule', atoms, bonds: normalizedBonds },
  })
}

export function decodeInt(buffer: Buffer): string {
  const source = buffer.toString('utf8')
  const lines = source.split(/\r?\n/)
  if (lines.shift()?.trim() !== 'INDRAW_INT_COMPRESSED') {
    throw new Error('INT 文件头无效')
  }
  const encoded = lines.join('').trim()
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('INT Base64 内容无效')
  }
  const decompressed = gunzipSync(Buffer.from(encoded, 'base64'), {
    maxOutputLength: MAX_DECOMPRESSED_BYTES,
  }).toString('utf8')
  const molLines = decompressed.split(/\r?\n/)
  const countsIndex = molLines.findIndex((line) => /^\s*\d+\s+\d+\s+.*V2000\s*$/.test(line))
  if (countsIndex < 3) throw new Error('INT 中没有完整的 MOL V2000 区段')
  const endIndex = molLines.findIndex((line, index) => index > countsIndex && line.trim() === 'M  END')
  if (endIndex < 0 || !decompressed.includes('InDrawENDTAG')) {
    throw new Error('INT MOL 区段或结束标记不完整')
  }
  const atomCount = Number.parseInt(molLines[countsIndex].slice(0, 3), 10)
  const bondCount = Number.parseInt(molLines[countsIndex].slice(3, 6), 10)
  const molBlock = molLines.slice(countsIndex - 3, endIndex + 1)
  if (atomCount < 1 || bondCount < 0 || molBlock.length < 5 + atomCount + bondCount) {
    throw new Error('INT MOL 计数行无效')
  }
  molBlock[0] = 'Imported from InDraw'
  for (let index = 0; index < atomCount; index += 1) {
    const line = molBlock[4 + index]
    const coordinates = [line.slice(0, 10), line.slice(10, 20), line.slice(20, 30)]
      .map((value) => Number(value))
    const label = line.slice(31, 34).trim()
    if (coordinates.some((value) => !Number.isFinite(value)) || !/^[A-Z][a-z]?$/.test(label)) {
      throw new Error('INT MOL 原子记录无效')
    }
    molBlock[4 + index] = coordinates
      .map((value) => value.toFixed(4).padStart(10))
      .join('') + ` ${label.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`
  }
  for (let index = 0; index < bondCount; index += 1) {
    const line = molBlock[4 + atomCount + index]
    const [begin, end, type] = line.trim().split(/\s+/).slice(0, 3).map(Number)
    if (
      !Number.isInteger(begin) || !Number.isInteger(end) ||
      begin < 1 || begin > atomCount || end < 1 || end > atomCount ||
      ![1, 2, 3, 4].includes(type)
    ) {
      throw new Error('INT MOL 化学键记录无效')
    }
    molBlock[4 + atomCount + index] =
      `${String(begin).padStart(3)}${String(end).padStart(3)}${String(type).padStart(3)}  0`
  }
  return `${molBlock.join('\n')}\n`
}
