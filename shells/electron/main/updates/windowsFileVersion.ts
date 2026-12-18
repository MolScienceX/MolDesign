import { open, type FileHandle } from 'node:fs/promises'

/**
 * 只读解析 Windows 可执行文件的版本资源，用来核对安装包的实际产品版本。
 *
 * 做法是按偏移读 PE 头、节表、资源目录，以及 RT_VERSION 里的 VS_VERSIONINFO。不执行样本，不启动任何
 * 进程。只读文件开头到版本资源之间的几百个字节到几 KB，不把整个文件读进内存。
 *
 * PE 头里的机器类型是启动器自身的类型。NSIS 安装包的启动器与目标应用的架构可以不同，不能拿它判断
 * 应用的架构；应用的架构以已验签的清单和本地预期值为准。这里只把机器类型原样返回，供调用方记录。
 */

export type PeMachine = 'x86' | 'x64' | 'arm64' | 'other'

export type WindowsFileVersionRejectReason = 'not-executable' | 'truncated' | 'no-version-resource' | 'invalid-version-resource'

export class WindowsFileVersionError extends Error {
  readonly reason: WindowsFileVersionRejectReason

  constructor(reason: WindowsFileVersionRejectReason, file: string) {
    super(`读取 Windows 文件版本失败（${reason}）：${file}`)
    this.name = 'WindowsFileVersionError'
    this.reason = reason
  }
}

export interface WindowsFileVersion {
  /** PE 头里的机器类型，即启动器自身的类型。 */
  readonly machine: PeMachine
  /** VS_FIXEDFILEINFO 里的产品版本，四段十进制。 */
  readonly productVersion: string
  /** 字符串表里的 ProductVersion；资源里没有这一项时为 undefined。 */
  readonly productVersionText: string | undefined
}

const MZ = 0x5a4d
const PE_SIGNATURE = 0x00004550
const RT_VERSION = 16
const FIXED_FILEINFO_SIGNATURE = 0xfeef04bd
const FIXED_FILEINFO_SIZE = 52
const VERSION_INFO_KEY_BYTES = 32
const MACHINES: ReadonlyMap<number, PeMachine> = new Map([[0x014c, 'x86'], [0x8664, 'x64'], [0xaa64, 'arm64']])
const align4 = (value: number): number => Math.ceil(value / 4) * 4

async function readExactly(handle: FileHandle, position: number, length: number, file: string): Promise<Buffer> {
  const buffer = Buffer.alloc(length)
  let filled = 0
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled)
    if (bytesRead === 0) throw new WindowsFileVersionError('truncated', file)
    filled += bytesRead
  }
  return buffer
}

/** 从 at 起读以 NUL 结尾的 UTF-16 字符串；没有结尾或过长时返回 undefined。 */
function readWideString(buffer: Buffer, at: number, maxLength: number): string | undefined {
  let end = at
  while (end + 1 < buffer.length && buffer.readUInt16LE(end) !== 0) {
    end += 2
    if (end - at > maxLength * 2) return undefined
  }
  if (end + 1 >= buffer.length) return undefined
  return buffer.toString('utf16le', at, end)
}

/** wType 为 1 时长度按 16 位字计，包含结尾的 NUL。 */
function readStringValue(buffer: Buffer, at: number, valueLength: number, type: number, limit: number): string | undefined {
  const bytes = type === 1 ? valueLength * 2 : valueLength
  if (bytes < 2 || at + bytes > limit || at + bytes > buffer.length) return undefined
  return buffer.toString('utf16le', at, at + bytes).replace(/\0+$/, '')
}

/** StringFileInfo 下的各张字符串表。 */
function readStringTables(buffer: Buffer, from: number, end: number): string | undefined {
  let found: string | undefined
  for (let table = from; table + 6 <= end;) {
    const tableLength = buffer.readUInt16LE(table)
    if (tableLength < 6) break
    found ??= readStrings(buffer, align4(table + 6 + 18), table + tableLength)
    table += align4(tableLength)
  }
  return found
}

/** 一张字符串表里的各个 String 节点，取 ProductVersion。 */
function readStrings(buffer: Buffer, from: number, end: number): string | undefined {
  for (let node = from; node + 6 <= end;) {
    const nodeLength = buffer.readUInt16LE(node)
    if (nodeLength < 6) break
    const valueLength = buffer.readUInt16LE(node + 2)
    const type = buffer.readUInt16LE(node + 4)
    if (readWideString(buffer, node + 6, 64) === 'ProductVersion') {
      return readStringValue(buffer, align4(node + 6 + 14 * 2), valueLength, type, node + nodeLength)
    }
    node += align4(nodeLength)
  }
  return undefined
}

function readProductVersionText(buffer: Buffer, from: number, end: number): string | undefined {
  let found: string | undefined
  for (let node = from; node + 6 <= end;) {
    const nodeLength = buffer.readUInt16LE(node)
    if (nodeLength < 6) break
    if (readWideString(buffer, node + 6, 32) === 'StringFileInfo') {
      found ??= readStringTables(buffer, align4(node + 6 + 15 * 2), node + nodeLength)
    }
    node += align4(nodeLength)
  }
  return found
}

const fixedVersion = (most: number, least: number): string => `${most >>> 16}.${most & 0xffff}.${least >>> 16}.${least & 0xffff}`

function parseVersionInfo(info: Buffer, machine: PeMachine, file: string): WindowsFileVersion {
  const invalid = (): never => { throw new WindowsFileVersionError('invalid-version-resource', file) }
  const length = info.readUInt16LE(0)
  const valueLength = info.readUInt16LE(2)
  if (length < 6 + VERSION_INFO_KEY_BYTES + FIXED_FILEINFO_SIZE || length > info.length) invalid()
  if (readWideString(info, 6, 32) !== 'VS_VERSION_INFO') invalid()
  // 键之后按 4 字节对齐，接着是定长版本信息。
  const fixedAt = align4(6 + VERSION_INFO_KEY_BYTES)
  if (valueLength < FIXED_FILEINFO_SIZE || info.readUInt32LE(fixedAt) !== FIXED_FILEINFO_SIGNATURE) invalid()
  const productVersion = fixedVersion(info.readUInt32LE(fixedAt + 16), info.readUInt32LE(fixedAt + 20))
  return Object.freeze({ machine, productVersion, productVersionText: readProductVersionText(info, fixedAt + FIXED_FILEINFO_SIZE, length) })
}

/** 读出文件的产品版本。文件不是 PE、被截断或没有版本资源时抛 WindowsFileVersionError。 */
export async function readWindowsFileVersion(file: string): Promise<WindowsFileVersion> {
  const handle = await open(file, 'r')
  const reject = (reason: WindowsFileVersionRejectReason): never => { throw new WindowsFileVersionError(reason, file) }
  try {
    const { size } = await handle.stat()
    // DOS 头、PE 签名、COFF 头、最小的可选头和一节节表。
    if (size < 64 + 4 + 20 + 96 + 40) reject('not-executable')
    const dos = await readExactly(handle, 0, 64, file)
    if (dos.readUInt16LE(0) !== MZ) reject('not-executable')
    const peOffset = dos.readUInt32LE(0x3c)
    // PE 头在文件开头附近，偏移离谱的文件不按 PE 处理。
    if (peOffset < 64 || peOffset > 0x10000) reject('not-executable')
    const coff = await readExactly(handle, peOffset, 24, file)
    if (coff.readUInt32LE(0) !== PE_SIGNATURE) reject('not-executable')
    const machine = MACHINES.get(coff.readUInt16LE(4)) ?? 'other'
    const sectionCount = coff.readUInt16LE(6)
    const optionalSize = coff.readUInt16LE(20)
    if (sectionCount === 0 || sectionCount > 96) reject('not-executable')
    // 可选头至少要装得下数据目录：PE32 是 96 字节起，PE32+ 是 112 字节起。
    if (optionalSize < 96 || optionalSize > 1024) reject('not-executable')
    const optional = await readExactly(handle, peOffset + 24, optionalSize, file)
    const magic = optional.readUInt16LE(0)
    const directoryOffset = magic === 0x10b ? 96 : magic === 0x20b ? 112 : -1
    // 至少要有第三项数据目录，资源目录在第三项。
    if (directoryOffset < 0 || optional.length < directoryOffset + 8 * 3) reject('not-executable')
    const resourceRva = optional.readUInt32LE(directoryOffset + 16)
    const resourceSize = optional.readUInt32LE(directoryOffset + 20)
    // 目录三层，每层至少一个目录头和一个条目，最后是一个数据项。
    if (resourceRva === 0 || resourceSize < 3 * (16 + 8) + 16) reject('no-version-resource')
    const table = await readExactly(handle, peOffset + 24 + optionalSize, 40 * sectionCount, file)
    const sections = Array.from({ length: sectionCount }, (_, index) => {
      const at = index * 40
      return {
        address: table.readUInt32LE(at + 12),
        length: Math.max(table.readUInt32LE(at + 8), table.readUInt32LE(at + 16)),
        raw: table.readUInt32LE(at + 20),
      }
    })
    const toOffset = (rva: number): number => {
      // 第一节之前是头部，地址与文件偏移相同。
      if (rva < (sections[0]?.address ?? 0)) return rva
      const section = sections.find((item) => rva >= item.address && rva < item.address + item.length)
      if (!section || section.raw === 0) return reject('truncated')
      return rva - section.address + section.raw
    }
    const resourceBase = toOffset(resourceRva)

    /** 读一层资源目录，返回选中条目的 OffsetToData。第一层按类型编号选。 */
    const findEntry = async (directory: number, wantedType: number | undefined): Promise<number> => {
      const header = await readExactly(handle, resourceBase + directory, 16, file)
      const count = header.readUInt16LE(12) + header.readUInt16LE(14)
      if (count === 0 || count > 4096 || directory + 16 + 8 * count > resourceSize) reject('no-version-resource')
      const entries = await readExactly(handle, resourceBase + directory + 16, 8 * count, file)
      for (let index = 0; index < count; index += 1) {
        const name = entries.readUInt32LE(index * 8)
        const offset = entries.readUInt32LE(index * 8 + 4)
        // 名称字符串条目的最高位是 1，不是类型编号。
        if (wantedType === undefined || (name & 0x80000000) === 0 && name === wantedType) return offset
      }
      return reject('no-version-resource')
    }
    const typeDirectory = await findEntry(0, RT_VERSION)
    if ((typeDirectory & 0x80000000) === 0) reject('no-version-resource')
    const languageDirectory = await findEntry(typeDirectory & 0x7fffffff, undefined)
    if ((languageDirectory & 0x80000000) === 0) reject('no-version-resource')
    const dataEntry = await findEntry(languageDirectory & 0x7fffffff, undefined)
    if ((dataEntry & 0x80000000) !== 0) reject('no-version-resource')
    const data = await readExactly(handle, resourceBase + dataEntry, 16, file)
    const infoRva = data.readUInt32LE(0)
    const infoSize = data.readUInt32LE(4)
    if (infoSize < 6 + VERSION_INFO_KEY_BYTES + FIXED_FILEINFO_SIZE || infoSize > 64 * 1024) reject('invalid-version-resource')
    return parseVersionInfo(await readExactly(handle, toOffset(infoRva), infoSize, file), machine, file)
  } finally {
    await handle.close()
  }
}

/**
 * 安装包的产品版本是否与清单版本相符。固定版本号和字符串表里的 ProductVersion 都要与清单版本的前三段
 * 相同；第四段是构建号，清单里没有，不作比较。
 */
export function productVersionMatches(version: WindowsFileVersion, expected: string): boolean {
  const wanted = expected.split('.').map(Number)
  if (wanted.length !== 3 || wanted.some((part) => !Number.isInteger(part))) return false
  const same = (text: string): boolean => {
    const parts = text.split('.').map(Number)
    return parts.length >= 3 && parts.length <= 4
      && parts.every((part) => Number.isInteger(part) && part >= 0)
      && parts.slice(0, 3).every((part, index) => part === wanted[index])
  }
  return same(version.productVersion) && (version.productVersionText === undefined || same(version.productVersionText))
}
