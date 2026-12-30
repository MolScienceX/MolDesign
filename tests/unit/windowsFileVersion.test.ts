import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { productVersionMatches, readWindowsFileVersion } from '../../shells/electron/main/updates/windowsFileVersion'
import { VERSION_INFO_OFFSET, buildWindowsExecutable } from './windowsPeFixture'

/**
 * B7-01D-1：只读解析 PE 版本资源。合成样本只用来解析，不会被执行；真实文件只读取系统里已有的。
 */
const systemDirectory = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const threeParts = (text: string): string => text.split('.').slice(0, 3).join('.')

describe('Windows 文件版本读取（B7-01D-1）', () => {
  let directory: string

  beforeEach(() => {
    directory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'moldesign-file-version-')))
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  const write = (name: string, bytes: Buffer | string): string => {
    const file = path.join(directory, name)
    writeFileSync(file, bytes)
    return file
  }

  it('读出合成安装包的产品版本和启动器自身的机器类型', async () => {
    const machines: Array<[number, string]> = [[0x8664, 'x64'], [0x014c, 'x86'], [0xaa64, 'arm64']]
    for (const [machine, label] of machines) {
      const file = write(`${label}.exe`, buildWindowsExecutable({ version: '1.10.3', machine, productVersionText: '1.10.3.0' }))
      expect(await readWindowsFileVersion(file), label).toEqual({ machine: label, productVersion: '1.10.3.0', productVersionText: '1.10.3.0' })
    }
  })

  it('没有字符串表时只返回固定版本号；第四段构建号原样保留', async () => {
    expect(await readWindowsFileVersion(write('plain.exe', buildWindowsExecutable({ version: '1.10.3', productVersionText: null }))))
      .toEqual({ machine: 'x64', productVersion: '1.10.3.0', productVersionText: undefined })
    expect(await readWindowsFileVersion(write('build.exe', buildWindowsExecutable({ version: '2.1.7.42' }))))
      .toEqual({ machine: 'x64', productVersion: '2.1.7.42', productVersionText: '2.1.7.42' })
  })

  it('读取不改动样本', async () => {
    const bytes = buildWindowsExecutable({ version: '1.10.3' })
    const file = write('sample.exe', bytes)
    await readWindowsFileVersion(file)
    expect(digest(readFileSync(file))).toBe(digest(bytes))
  })

  it('不是 PE、被截断或没有版本资源时明确拒绝', async () => {
    const text = 'this is not an executable, padded so that only the format check can reject it'.padEnd(300, '.')
    await expect(readWindowsFileVersion(write('text.exe', text))).rejects.toMatchObject({ reason: 'not-executable' })
    await expect(readWindowsFileVersion(write('short.exe', Buffer.alloc(100)))).rejects.toMatchObject({ reason: 'not-executable' })
    const complete = buildWindowsExecutable({ version: '1.10.3' })
    await expect(readWindowsFileVersion(write('cut.exe', complete.subarray(0, 0x400 + 0x30)))).rejects.toMatchObject({ reason: 'truncated' })
    await expect(readWindowsFileVersion(write('no-resource.exe', buildWindowsExecutable({ version: '1.10.3', versionResource: false }))))
      .rejects.toMatchObject({ reason: 'no-version-resource' })
    const broken = Buffer.from(complete)
    // 定长版本信息的签名在 VS_VERSIONINFO 的第 40 字节。
    broken.writeUInt32LE(0, 0x400 + VERSION_INFO_OFFSET + 40)
    await expect(readWindowsFileVersion(write('broken.exe', broken))).rejects.toMatchObject({ reason: 'invalid-version-resource' })
    await expect(readWindowsFileVersion(write('oversized.exe', buildWindowsExecutable({ version: '1.10.3', versionResourceSize: 70_000 }))))
      .rejects.toMatchObject({ reason: 'invalid-version-resource' })
    await expect(readWindowsFileVersion(write('undersized.exe', buildWindowsExecutable({ version: '1.10.3', versionResourceSize: 20 }))))
      .rejects.toMatchObject({ reason: 'invalid-version-resource' })
    // PE 偏移离谱的文件不按 PE 处理。
    const stray = Buffer.from(complete)
    stray.writeUInt32LE(0x7fffffff, 0x3c)
    await expect(readWindowsFileVersion(write('stray.exe', stray))).rejects.toMatchObject({ reason: 'not-executable' })
  })

  // A Linux Node process is ELF. Cross-platform runs can supply a matching
  // Windows Node binary as a read-only PE fixture, without executing it.
  const windowsNode = process.platform === 'win32' ? process.execPath : process.env.MOLDESIGN_TEST_WINDOWS_NODE
  it.runIf(windowsNode)('node.exe：产品版本等于运行中的 Node 版本，机器类型等于 process.arch', async () => {
    const running = process.version.slice(1)
    const version = await readWindowsFileVersion(windowsNode!)
    expect(version.machine).toBe(process.arch)
    expect(threeParts(version.productVersion)).toBe(running)
    expect(version.productVersionText, 'node.exe 的字符串表里有 ProductVersion').toBe(running)
    expect(productVersionMatches(version, running)).toBe(true)
    expect(productVersionMatches(version, '0.0.1')).toBe(false)
    expect(productVersionMatches(version, `${running}.0`)).toBe(false)
  })

  it.runIf(process.platform === 'linux')('Linux 运行程序不能作为 Windows 安装包', async () => {
    await expect(readWindowsFileVersion('/proc/self/exe')).rejects.toMatchObject({ reason: 'not-executable' })
  })

  it.runIf(existsSync(path.join(systemDirectory, 'notepad.exe')))('系统自带的记事本：能读出四段产品版本', async () => {
    const version = await readWindowsFileVersion(path.join(systemDirectory, 'notepad.exe'))
    expect(version.productVersion).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
  })

  // 32 位系统目录不一定存在（64 位系统上通常是 SysWOW64）。
  it.runIf(existsSync(path.join(systemDirectory, '..', 'SysWOW64', 'notepad.exe')))('32 位的记事本：PE32 格式，机器类型是 x86', async () => {
    const version = await readWindowsFileVersion(path.join(systemDirectory, '..', 'SysWOW64', 'notepad.exe'))
    expect(version.machine).toBe('x86')
    expect(version.productVersion).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
  })

  it('与清单版本的比较只看前三段，第四段不比；两处版本互相矛盾或格式不对都不符', () => {
    expect(productVersionMatches({ machine: 'x64', productVersion: '1.10.3.0', productVersionText: '1.10.3' }, '1.10.3')).toBe(true)
    expect(productVersionMatches({ machine: 'x86', productVersion: '1.10.3.7', productVersionText: '1.10.3.7' }, '1.10.3')).toBe(true)
    expect(productVersionMatches({ machine: 'x86', productVersion: '1.10.4.0', productVersionText: undefined }, '1.10.3')).toBe(false)
    expect(productVersionMatches({ machine: 'x86', productVersion: '1.10.3.0', productVersionText: '1.10.4' }, '1.10.3')).toBe(false)
    expect(productVersionMatches({ machine: 'x86', productVersion: '1.10.3.0', productVersionText: '1.10' }, '1.10.3')).toBe(false)
    expect(productVersionMatches({ machine: 'x86', productVersion: '1.10.3.0.1', productVersionText: undefined }, '1.10.3')).toBe(false)
    expect(productVersionMatches({ machine: 'x86', productVersion: '1.10.3.0', productVersionText: undefined }, '1.10')).toBe(false)
  })
})
