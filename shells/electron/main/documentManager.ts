import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { NATIVE_DOCUMENT_EXTENSION } from '../../../shared/branding'
import { decodeInt, decodeKdx } from './documentCodecs'

export const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024

const DOCUMENT_EXTENSIONS = new Set([
  NATIVE_DOCUMENT_EXTENSION,
  'ket',
  'mol',
  'rxn',
  'sdf',
  'smi',
  'cdxml',
  'cdx',
  'kdx',
  'int',
].map((extension) => `.${extension}`))

export function extractFileArg(
  argv: readonly string[],
  workingDirectory = process.cwd(),
): string | null {
  for (const argument of argv) {
    const trimmedArgument = argument.trim()
    if (!trimmedArgument || trimmedArgument.startsWith('-')) {
      continue
    }

    const unquotedArgument = trimmedArgument.replace(/^(['"])(.*)\1$/, '$2').trim()
    if (
      unquotedArgument.startsWith('-') ||
      !DOCUMENT_EXTENSIONS.has(path.extname(unquotedArgument).toLowerCase())
    ) {
      continue
    }

    const filePath = path.resolve(workingDirectory, unquotedArgument)
    try {
      if (statSync(filePath).isFile()) {
        return filePath
      }
    } catch {
      continue
    }
  }

  return null
}

export async function readDocument(filePath: string): Promise<string> {
  const details = await stat(filePath)
  if (!details.isFile()) {
    throw new Error('所选路径不是文件')
  }
  if (details.size > MAX_DOCUMENT_BYTES) {
    throw new Error('文件超过 64 MiB 大小限制')
  }
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.cdx' || extension === `.${NATIVE_DOCUMENT_EXTENSION}`) {
    return readFile(filePath, 'base64')
  }
  if (extension === '.kdx') {
    return decodeKdx(await readFile(filePath))
  }
  if (extension === '.int') {
    return decodeInt(await readFile(filePath))
  }

  return readFile(filePath, 'utf8')
}

export async function readBinaryDocument(filePath: string): Promise<string> {
  const details = await stat(filePath)
  if (!details.isFile()) {
    throw new Error('所选路径不是文件')
  }
  if (details.size > MAX_DOCUMENT_BYTES) {
    throw new Error('文件超过 64 MiB 大小限制')
  }
  return readFile(filePath, 'base64')
}

export async function writeDocumentAtomic(
  filePath: string,
  content: string | Buffer,
): Promise<void> {
  const size = typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.length
  if (size > MAX_DOCUMENT_BYTES) {
    throw new Error('文件超过 64 MiB 大小限制')
  }
  const temporaryPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  )

  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, filePath)
  } catch (error) {
    try {
      await unlink(temporaryPath)
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('写入文件失败，且临时文件清理失败', { cause: error })
      }
    }
    throw error
  }
}
