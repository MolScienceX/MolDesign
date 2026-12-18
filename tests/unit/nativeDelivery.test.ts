import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const verifier = path.resolve('scripts/verify-native.mjs')
const manifest = 'resources/native-hashes.json'
const record = 'resources/native-inputs.json'
const server = 'resources/ole/Win32/MolDesign.Ole.exe'
let root: string

function run(...args: string[]) {
  return spawnSync(process.execPath, [verifier, ...args], { cwd: root, encoding: 'utf8' })
}

function copy(source: string, dest = source) {
  const to = path.join(root, dest)
  mkdirSync(path.dirname(to), { recursive: true })
  copyFileSync(source, to)
}

describe('AC-013 原生源码、分发文件与候选包', { timeout: 30_000 }, () => {
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'moldesign-native-check-'))
    const files = Object.keys(JSON.parse(readFileSync(record, 'utf8')) as Record<string, string>)
    for (const file of [...files, manifest, record]) copy(file)
  })

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('接受换行转换，拒绝源码单独变化，日常检查不改登记文件', () => {
    const src = path.join(root, 'native/ole/OleObject.cpp')
    const crlf = readFileSync(src, 'utf8').replace(/\r?\n/g, '\r\n')
    writeFileSync(src, crlf)
    expect(run().status).toBe(0)
    writeFileSync(src, crlf + '// changed\n')
    const result = run()
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('native/ole/OleObject.cpp')
    expect(run('--record-inputs').status).not.toBe(0)
    expect(run('--compare', 'resources', '--record-inputs').status).not.toBe(0)
    expect(readFileSync(path.join(root, record))).toEqual(readFileSync(record))
  })

  it('替换服务端并同时重算旧式 EXE 清单仍被拒绝', () => {
    const changed = Buffer.concat([readFileSync(server), Buffer.from('different build')])
    writeFileSync(path.join(root, server), changed)
    const hashes = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, string>
    hashes[server] = createHash('sha256').update(changed).digest('hex')
    writeFileSync(path.join(root, manifest), JSON.stringify(hashes))
    const result = run()
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('原生源码与分发记录不符')
    expect(result.stderr).toContain(server)
  })

  it('包内只需运行组件，漏一个架构或用错服务端都失败', () => {
    const x64 = 'resources/ole/x64/MolDesign.Ole.exe'
    for (const file of [x64, 'resources/office/MolDesign.Office.exe']) copy(file, 'app/' + file)
    const check = () => run('--package', 'app/resources')
    const missing = check()
    expect(missing.status).not.toBe(0)
    expect(missing.stderr).toContain('原生组件读取失败')
    expect(missing.stderr).toContain('Win32')
    copy(x64, 'app/' + server)
    const wrong = check()
    expect(wrong.status).not.toBe(0)
    expect(wrong.stderr).toContain('原生组件架构错误')
    copy(server, 'app/' + server)
    expect(check().status).toBe(0)
    const incomplete = run('--compare', 'app/resources', '--record-inputs')
    expect(incomplete.status).not.toBe(0)
    expect(incomplete.stderr).toContain('MolDesign.OleObjectLifecycleTests.exe')
    expect(readFileSync(path.join(root, record))).toEqual(readFileSync(record))
  })

  it('仅显式复核完整对照目录后能登记输入，日常构建仍会检查新记录', () => {
    const hashes = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, string>
    for (const file of Object.keys(hashes)) copy(file, 'rebuilt/' + file)
    const added = path.join(root, 'native/ole/Extra.h')
    writeFileSync(added, '// new header\n')
    expect(run('--compare', 'rebuilt/resources').stderr).toContain('native/ole/Extra.h')
    expect(run('--compare', 'rebuilt/resources', '--record-inputs').status).toBe(0)
    expect(run().status).toBe(0)
    rmSync(added)
    expect(run().stderr).toContain('native/ole/Extra.h')
  })
})
