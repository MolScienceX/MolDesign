import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import packageJson from '../../package.json'

const agreementBytes = readFileSync(path.resolve('build/installer-agreement.txt'))
const agreement = agreementBytes.toString('utf16le').replace(/^\uFEFF/, '')
const brandNotice = readFileSync(path.resolve('build/BRAND_NOTICE.txt'), 'utf8')
const builderConfig = readFileSync(
  path.resolve('shells/electron/electron-builder.yml'),
  'utf8',
)

describe('installer agreement', () => {
  it('uses UTF-16 LE with a BOM for the Unicode NSIS license page', () => {
    expect(agreementBytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xfe]))
    expect(agreement).toContain('分子设计（MolDesign）软件许可')
  })

  it('ships the same Apache-2.0 terms and bilingual attribution with the application', () => {
    const read = (file: string) => readFileSync(path.resolve(file), 'utf8').replace(/\r\n/g, '\n').trim()
    const license = read('LICENSE')
    const notice = read('NOTICE')
    const normalized = agreement.replace(/\r\n/g, '\n').trim()
    expect(packageJson.license).toBe('Apache-2.0')
    expect(JSON.parse(read('package-lock.json')).packages[''].license).toBe(packageJson.license)
    expect(JSON.parse(read('packages/plugin-sdk/package.json')).license).toBe(packageJson.license)
    expect(license).toEqual(read('build/APACHE-2.0.txt'))
    expect(license).toContain('Version 2.0, January 2004')
    expect(license).toContain('the original version of the Work')
    expect(normalized.endsWith(license)).toBe(true)
    expect(notice).toContain('MolDesign 项目作者及贡献者')
    expect(notice).toContain('MolDesign authors and contributors')
    expect(normalized).toContain(notice)
    expect(builderConfig).toContain('license: build/installer-agreement.txt')
    for (const name of ['APACHE-2.0', 'NOTICE', 'THIRD_PARTY_NOTICES', 'BRAND_NOTICE']) {
      expect(agreement).toContain('licenses/' + name + '.txt')
      expect(builderConfig).toContain('to: licenses/' + name + '.txt')
    }
  })

  it('requires permission for brand use without restricting descriptive terms', () => {
    for (const name of ['MolDesign', '分子设计', '分子科学', 'MolScience']) {
      expect(brandNotice).toContain(name)
    }
    expect(brandNotice).toContain('事先书面许可')
    expect(brandNotice).toContain('通用科学、技术或描述性用语')
    expect(brandNotice).toContain('不限制 Apache License 2.0 授予的软件')
  })

  it('defines cloud authorization scope, renewal, and refusal rules', () => {
    expect(agreement).toContain('安装本软件本身不会导致分子结构被上传')
    expect(agreement).toContain('不构成对所有未来上传的永久、概括授权')
    expect(agreement).toContain('可以不再每次弹窗')
    expect(agreement).toContain('每次上传前询问')
    expect(agreement).toContain('撤回授权')
    expect(agreement).toContain('拒绝或撤回不影响')
  })
})
