import { mkdir, mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_DOCUMENT_BYTES,
  extractFileArg,
  readBinaryDocument,
  readDocument,
  writeDocumentAtomic,
} from '../../shells/electron/main/documentManager'

const testResultsDirectory = path.resolve('test-results')
let temporaryDirectory: string

beforeEach(async () => {
  await mkdir(testResultsDirectory, { recursive: true })
  temporaryDirectory = await mkdtemp(path.join(testResultsDirectory, 'document-manager-'))
})

afterEach(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true })
})

describe('extractFileArg', () => {
  it.each(['.mold', '.ket', '.mol', '.rxn', '.sdf', '.smi', '.cdxml', '.cdx', '.kdx', '.int'])('支持 %s 文件', async (extension) => {
    const filePath = path.join(temporaryDirectory, `structure with spaces${extension}`)
    await writeFile(filePath, '内容', 'utf8')

    expect(extractFileArg(['electron', '--inspect', filePath])).toBe(filePath)
  })

  it('兼容额外引号、相对路径和大小写扩展名', async () => {
    const filePath = path.join(temporaryDirectory, 'relative document.MOL')
    await writeFile(filePath, '内容', 'utf8')

    expect(extractFileArg([`  "${path.basename(filePath)}"  `], temporaryDirectory)).toBe(filePath)
    expect(extractFileArg([`'${path.basename(filePath)}'`], temporaryDirectory)).toBe(filePath)
  })

  it('忽略可执行路径、选项、不存在的路径和目录', async () => {
    const directoryPath = path.join(temporaryDirectory, 'directory.mol')
    await mkdir(directoryPath)

    expect(
      extractFileArg(
        ['C:\\Program Files\\MolDesign\\MolDesign.exe', '--file=document.mol', directoryPath],
        temporaryDirectory,
      ),
    ).toBeNull()
    expect(extractFileArg(['missing.ket'], temporaryDirectory)).toBeNull()
  })

  it('返回第一个有效的文档路径', async () => {
    const missingPath = path.join(temporaryDirectory, 'missing.sdf')
    const filePath = path.join(temporaryDirectory, 'valid.rxn')
    await writeFile(filePath, '内容', 'utf8')

    expect(extractFileArg([missingPath, filePath])).toBe(filePath)
  })
})

describe('writeDocumentAtomic', () => {
  it('以 UTF-8 原子替换文件且不留下临时文件', async () => {
    const filePath = path.join(temporaryDirectory, 'document.mol')
    await writeFile(filePath, '旧内容', 'utf8')

    await writeDocumentAtomic(filePath, '新的分子内容\nMolDesign')

    expect(await readFile(filePath, 'utf8')).toBe('新的分子内容\nMolDesign')
    expect(await readdir(temporaryDirectory)).toEqual(['document.mol'])
  })

  it('替换失败时清理临时文件', async () => {
    const filePath = path.join(temporaryDirectory, 'target')
    await mkdir(filePath)

    await expect(writeDocumentAtomic(filePath, '内容')).rejects.toThrow()
    expect(await readdir(temporaryDirectory)).toEqual(['target'])
  })
})

describe('CDX binary documents', () => {
  it('以 base64 读取和原子写入二进制内容', async () => {
    const filePath = path.join(temporaryDirectory, 'structure.cdx')
    const bytes = Buffer.from([86, 106, 67, 68, 0, 255, 42])

    await writeDocumentAtomic(filePath, bytes)

    expect(await readDocument(filePath)).toBe(bytes.toString('base64'))
    expect(await readFile(filePath)).toEqual(bytes)
    expect(await readdir(temporaryDirectory)).toEqual(['structure.cdx'])
  })

  it('MOLD 文档通过通用读取和专用二进制通道均返回 base64', async () => {
    const filePath = path.join(temporaryDirectory, 'structure.mold')
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 255])

    await writeDocumentAtomic(filePath, bytes)

    expect(await readDocument(filePath)).toBe(bytes.toString('base64'))
    expect(await readBinaryDocument(filePath)).toBe(bytes.toString('base64'))
  })
})

describe('document size limits', () => {
  it('在读取和写盘前拒绝超限文件', async () => {
    const filePath = path.join(temporaryDirectory, 'large.mold')
    await writeFile(filePath, '', 'utf8')
    await truncate(filePath, MAX_DOCUMENT_BYTES + 1)

    await expect(readDocument(filePath)).rejects.toThrow('64 MiB')
    await expect(writeDocumentAtomic(
      path.join(temporaryDirectory, 'too-large.mold'),
      Buffer.alloc(MAX_DOCUMENT_BYTES + 1),
    )).rejects.toThrow('64 MiB')
  })
})
