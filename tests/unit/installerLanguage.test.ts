import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  parseInstallerLanguage,
  readInstallerLanguage,
  resolveInitialLanguage,
} from '../../shells/electron/main/installerLanguage'

let directory: string

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'moldesign-installer-language-'))
})

afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('installer language for first launch', () => {
  it('F-053 shows Chinese and English before choosing the installer language', async () => {
    const [config, header] = await Promise.all([
      readFile('shells/electron/electron-builder.yml', 'utf8'),
      readFile('build/ole-registration.nsh', 'utf8'),
    ])
    expect(config).toContain('include: build/ole-registration.nsh')
    expect(config).toMatch(/installerLanguages:\s+- zh_CN\s+- en_US/)
    expect(header).toMatch(/^!define MUI_LANGDLL_WINDOWTITLE "安装语言 \/ Installer Language"/m)
    expect(header).toMatch(/^!define MUI_LANGDLL_INFO "请选择安装语言。\$\\r\$\\nPlease select a language\."/m)
  })

  it('asks once and inherits the original selection only in the UAC child', async () => {
    const [config, header] = await Promise.all([
      readFile('shells/electron/electron-builder.yml', 'utf8'),
      readFile('build/ole-registration.nsh', 'utf8'),
    ])
    expect(config).toContain('displayLanguageSelector: false')
    const init = header.match(/^!macro preInit\s+([\s\S]*?)^!macroend/m)?.[1] ?? ''
    expect(init).toContain('${IfNot} ${Silent}')
    const [elevated, initial] = init.split('${Else}')
    expect(elevated).toContain('${If} ${UAC_IsInnerInstance}')
    expect(elevated).toContain('!insertmacro UAC_AsUser_GetGlobal $0 $LANGUAGE')
    expect(elevated).toContain('StrCpy $LANGUAGE $0')
    expect(initial).toContain('!insertmacro MUI_LANGDLL_DISPLAY')
    expect(header.match(/!insertmacro MUI_LANGDLL_DISPLAY/g)).toHaveLength(1)
  })

  it('keeps a valid existing user preference even when the installer language differs', () => {
    expect(resolveInitialLanguage('en', 'zh-CN')).toEqual({ locale: 'en', source: 'preference' })
    expect(resolveInitialLanguage('zh-CN', 'en')).toEqual({ locale: 'zh-CN', source: 'preference' })
  })

  it('uses the installer language only when no valid preference exists', () => {
    expect(resolveInitialLanguage(undefined, 'en')).toEqual({ locale: 'en', source: 'installer' })
    expect(resolveInitialLanguage(null, 'zh-CN')).toEqual({ locale: 'zh-CN', source: 'installer' })
    expect(resolveInitialLanguage('fr', 'en')).toEqual({ locale: 'en', source: 'installer' })
  })

  it('falls back to Simplified Chinese for missing or invalid installer values', () => {
    expect(resolveInitialLanguage(undefined, undefined)).toEqual({ locale: 'zh-CN', source: 'default' })
    expect(resolveInitialLanguage('', '')).toEqual({ locale: 'zh-CN', source: 'default' })
    expect(resolveInitialLanguage('en-US', 'english')).toEqual({ locale: 'zh-CN', source: 'default' })
    expect(parseInstallerLanguage('zh-CN\nextra')).toBeNull()
    expect(parseInstallerLanguage(42)).toBeNull()
  })

  it('accepts only the supported whitelist and tolerates BOM/whitespace', () => {
    expect(parseInstallerLanguage('\uFEFF en \r\n')).toBe('en')
    expect(parseInstallerLanguage('zh-CN')).toBe('zh-CN')
    expect(parseInstallerLanguage('en-US')).toBeNull()
    expect(parseInstallerLanguage('zh')).toBeNull()
  })

  it('reads the installer language file and treats missing or malformed files as absent', async () => {
    const valid = path.join(directory, 'installer-language.txt')
    const invalid = path.join(directory, 'installer-language-invalid.txt')
    const oversized = path.join(directory, 'installer-language-oversized.txt')
    await writeFile(valid, 'en\n', 'utf8')
    await writeFile(invalid, 'de-DE', 'utf8')
    await writeFile(oversized, 'en'.padEnd(200, ' '), 'utf8')
    expect(readInstallerLanguage(valid)).toBe('en')
    expect(readInstallerLanguage(invalid)).toBeNull()
    expect(readInstallerLanguage(oversized)).toBeNull()
    expect(readInstallerLanguage(path.join(directory, 'missing.txt'))).toBeNull()
    expect(readInstallerLanguage(undefined)).toBeNull()
  })

  it('is stable across repeated launches and re-resolution', () => {
    const first = resolveInitialLanguage(undefined, 'en')
    for (let index = 0; index < 3; index += 1) {
      expect(resolveInitialLanguage(undefined, 'en')).toEqual(first)
    }
    expect(first).toEqual({ locale: 'en', source: 'installer' })
  })
})
