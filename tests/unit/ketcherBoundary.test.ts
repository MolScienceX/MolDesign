import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name)
    return statSync(file).isDirectory() ? files(file) : file.endsWith('.ts') || file.endsWith('.tsx') ? [file] : []
  })
}

describe('Ketcher 单一进口', () => {
  it('上游包只在 src/ketcher 内被直接引用', () => {
    const violations = files(path.resolve('packages/core/src'))
      .filter((file) => !file.includes(`${path.sep}ketcher${path.sep}`))
      .filter((file) => /(?:from\s+|import\s*\(\s*)['"]ketcher-/.test(readFileSync(file, 'utf8')))
    expect(violations).toEqual([])
  })
})
