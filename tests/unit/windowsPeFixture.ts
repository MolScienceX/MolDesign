/**
 * B7-01D-1：造最小的 Windows PE 文件，带或不带版本资源。只给单测当安装包样本，不能运行。
 * 布局：DOS 头、PE 签名、COFF 头、可选头（含数据目录）、一节节表，然后是一个 .rsrc 节。
 */

export interface WindowsExecutableOptions {
  /** 版本资源里的产品版本，三段。 */
  version: string
  /** PE 头的机器类型：0x8664 是 x64，0x014c 是 x86，0xaa64 是 arm64。默认 x64。 */
  machine?: number
  /** 字符串表里的 ProductVersion；null 表示不写字符串表。默认与 version 相同。 */
  productVersionText?: string | null
  /** 文件总字节数。默认 5 KiB。 */
  size?: number
  /** false 时资源节里没有版本资源。 */
  versionResource?: boolean
  /** 写进资源头的版本信息长度，默认等于实际内容。 */
  versionResourceSize?: number
}

const DOS_SIZE = 64
const PE_OFFSET = 64
const RESOURCE_RAW = 0x400
const RESOURCE_RVA = 0x2000
const RESOURCE_RAW_SIZE = 0x1000
const align4 = (value: number): number => Math.ceil(value / 4) * 4

/** 一个字符串节点：头、键、补齐、值。 */
function stringNode(key: string, value: string): Buffer {
  const keyBytes = Buffer.from(`${key}\0`, 'utf16le')
  const valueBytes = Buffer.from(`${value}\0`, 'utf16le')
  const valueAt = align4(6 + keyBytes.length)
  const node = Buffer.alloc(valueAt + align4(valueBytes.length))
  node.writeUInt16LE(node.length, 0)
  node.writeUInt16LE(value.length + 1, 2)
  node.writeUInt16LE(1, 4)
  keyBytes.copy(node, 6)
  valueBytes.copy(node, valueAt)
  return node
}

/** 带键的节点，值长度为 0，后面依次接子节点。 */
function branchNode(key: string, children: Buffer[]): Buffer {
  const keyBytes = Buffer.from(`${key}\0`, 'utf16le')
  const start = align4(6 + keyBytes.length)
  const node = Buffer.alloc(start + children.reduce((total, child) => total + child.length, 0))
  node.writeUInt16LE(node.length, 0)
  node.writeUInt16LE(0, 2)
  node.writeUInt16LE(1, 4)
  keyBytes.copy(node, 6)
  let at = start
  for (const child of children) {
    child.copy(node, at)
    at += child.length
  }
  return node
}

function versionInfo(options: WindowsExecutableOptions): Buffer {
  const [major = 0, minor = 0, build = 0, revision = 0] = options.version.split('.').map(Number)
  const strings = [stringNode('CompanyName', 'MolDesign test fixture')]
  if (options.productVersionText !== null) strings.push(stringNode('ProductVersion', options.productVersionText ?? options.version))
  strings.push(stringNode('FileVersion', options.version))
  const stringFileInfo = branchNode('StringFileInfo', [branchNode('040904b0', strings)])
  const keyBytes = Buffer.from('VS_VERSION_INFO\0', 'utf16le')
  const fixedAt = align4(6 + keyBytes.length)
  const info = Buffer.alloc(fixedAt + 52 + stringFileInfo.length)
  info.writeUInt16LE(info.length, 0)
  info.writeUInt16LE(52, 2)
  info.writeUInt16LE(0, 4)
  keyBytes.copy(info, 6)
  info.writeUInt32LE(0xfeef04bd, fixedAt)
  info.writeUInt32LE(0x00010000, fixedAt + 4)
  info.writeUInt32LE((major << 16) | minor, fixedAt + 8)
  info.writeUInt32LE((build << 16) | revision, fixedAt + 12)
  info.writeUInt32LE((major << 16) | minor, fixedAt + 16)
  info.writeUInt32LE((build << 16) | revision, fixedAt + 20)
  info.writeUInt32LE(0x3f, fixedAt + 24)
  info.writeUInt32LE(0x40004, fixedAt + 32)
  info.writeUInt32LE(1, fixedAt + 36)
  stringFileInfo.copy(info, fixedAt + 52)
  return info
}

/** .rsrc 节：三层资源目录（类型 → 名称 → 语言）指向 VS_VERSIONINFO，版本信息从 0x60 开始。 */
export const VERSION_INFO_OFFSET = 0x60

function resourceSection(options: WindowsExecutableOptions): Buffer {
  if (options.versionResource === false) return Buffer.alloc(0x40)
  const info = versionInfo(options)
  const section = Buffer.alloc(VERSION_INFO_OFFSET + info.length)
  // 根目录在 0x00：类型 16（RT_VERSION），指向第二层目录 0x18。
  section.writeUInt16LE(1, 14)
  section.writeUInt32LE(16, 16)
  section.writeUInt32LE(0x80000018, 20)
  // 第二层在 0x18：名称编号 1，指向第三层目录 0x30。
  section.writeUInt16LE(1, 0x18 + 14)
  section.writeUInt32LE(1, 0x28)
  section.writeUInt32LE(0x80000030, 0x2c)
  // 第三层在 0x30：语言 0x409，指向数据项 0x48。
  section.writeUInt16LE(1, 0x30 + 14)
  section.writeUInt32LE(0x409, 0x40)
  section.writeUInt32LE(0x48, 0x44)
  // 数据项：版本信息的相对虚拟地址和大小。
  section.writeUInt32LE(RESOURCE_RVA + VERSION_INFO_OFFSET, 0x48)
  section.writeUInt32LE(options.versionResourceSize ?? info.length, 0x4c)
  info.copy(section, VERSION_INFO_OFFSET)
  return section
}

export function buildWindowsExecutable(options: WindowsExecutableOptions): Buffer {
  const machine = options.machine ?? 0x8664
  const optionalSize = machine === 0x014c ? 224 : 240
  const resource = resourceSection(options)
  const file = Buffer.alloc(Math.max(options.size ?? RESOURCE_RAW + RESOURCE_RAW_SIZE, RESOURCE_RAW + resource.length))
  file.write('MZ', 0, 'ascii')
  file.writeUInt32LE(PE_OFFSET, 0x3c)
  file.write('PE\0\0', PE_OFFSET, 'ascii')
  const coff = PE_OFFSET + 4
  file.writeUInt16LE(machine, coff)
  file.writeUInt16LE(1, coff + 2)
  file.writeUInt16LE(optionalSize, coff + 16)
  file.writeUInt16LE(0x0022, coff + 18)
  const optional = coff + 20
  const is32 = machine === 0x014c
  file.writeUInt16LE(is32 ? 0x10b : 0x20b, optional)
  file.writeUInt32LE(16, optional + (is32 ? 92 : 108))
  const directories = optional + (is32 ? 96 : 112)
  file.writeUInt32LE(RESOURCE_RVA, directories + 16)
  file.writeUInt32LE(resource.length, directories + 20)
  const section = optional + optionalSize
  file.write('.rsrc', section, 'ascii')
  file.writeUInt32LE(RESOURCE_RAW_SIZE, section + 8)
  file.writeUInt32LE(RESOURCE_RVA, section + 12)
  file.writeUInt32LE(RESOURCE_RAW_SIZE, section + 16)
  file.writeUInt32LE(RESOURCE_RAW, section + 20)
  file.writeUInt32LE(0x40000040, section + 36)
  resource.copy(file, RESOURCE_RAW)
  return file
}
