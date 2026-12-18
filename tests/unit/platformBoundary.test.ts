import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getPlatform, initPlatform, resetPlatformForTests } from '../../packages/core/src/platform'

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name)
    return statSync(file).isDirectory() ? sourceFiles(file) : file.endsWith('.ts') || file.endsWith('.tsx') ? [file] : []
  })
}

describe('平台边界', () => {
  it('业务代码不直接依赖 window.desktopApi', () => {
    const violations = sourceFiles(path.resolve('packages/core/src'))
      .filter((file) => readFileSync(file, 'utf8').includes('desktopApi'))
    expect(violations).toEqual([])
  })

  it('未初始化时给出中文错误，初始化后返回同一实现', () => {
    resetPlatformForTests()
    expect(() => getPlatform()).toThrow('平台能力尚未初始化')
    const implementation = { capabilities: {} } as never
    initPlatform(implementation)
    expect(getPlatform()).toBe(implementation)
    resetPlatformForTests()
  })
})
