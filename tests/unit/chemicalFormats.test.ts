import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SAVE_FORMAT,
  ensureFormatExtension,
  fileNameForFormat,
  localizedOpenDocumentFilters,
  openDocumentFilters,
  saveDocumentFormats,
  saveFormatLabel,
  saveFormatName,
  writableFormatForPath,
} from '../../packages/core/src/services/document/chemicalFormats'
import { setSessionLocale } from '../../shared/i18n'

describe('document format policy', () => {
  it('defaults to the lossless MOLD container and keeps chemical formats as explicit options', () => {
    expect(DEFAULT_SAVE_FORMAT).toBe('mold')
    expect(saveDocumentFormats[0]).toMatchObject({ value: 'mold', binary: true })
    expect(saveDocumentFormats[1].value).toBe('mol-v3000')
    expect(fileNameForFormat('未命名.mol', DEFAULT_SAVE_FORMAT)).toBe('未命名.mold')
    expect(ensureFormatExtension('structure', DEFAULT_SAVE_FORMAT)).toBe('structure.mold')
  })

  it('preserves the opened writable format and treats KDX/INT/KET as import-only', () => {
    expect(writableFormatForPath('a.mol', '\n\n\nV3000')).toBe('mol-v3000')
    expect(writableFormatForPath('a.mol', '\n\n\nV2000')).toBe('mol-v2000')
    expect(writableFormatForPath('a.smi', 'CCO')).toBe('smiles')
    expect(writableFormatForPath('a.mold', '{}')).toBe('mold')
    expect(writableFormatForPath('a.kdx', '{}')).toBeNull()
    expect(writableFormatForPath('a.int', 'V2000')).toBeNull()
    expect(writableFormatForPath('a.ket', '{}')).toBeNull()
  })

  it('detects V3000 only from the counts line', () => {
    const v2000 = 'Title containing V3000\nMolDesign\n\n  3  2  0  0  0  0  0  0  0  0999 V2000\n'
    const v3000 = 'Plain title\nMolDesign\n\n  0  0  0     0  0            999 V3000\n'
    expect(writableFormatForPath('a.mol', v2000)).toBe('mol-v2000')
    expect(writableFormatForPath('a.mol', v3000)).toBe('mol-v3000')
  })

  it('offers both supplied third-party formats in the unified open dialog', () => {
    const extensions = openDocumentFilters[0].extensions
    expect(extensions).toContain('kdx')
    expect(extensions).toContain('int')
    expect(extensions).toContain('mol')
  })
})

describe('save/open dialog localization', () => {
  it('uses localized format names in English and restores Chinese fallbacks', () => {
    setSessionLocale('en')
    expect(saveFormatLabel('mold')).toBe('MolDesign document (.mold)')
    expect(saveFormatLabel('mol-v3000')).toBe('MOL V3000 (.mol)')
    expect(saveFormatName('mold')).toBe('MolDesign document')
    expect(localizedOpenDocumentFilters()[0].name).toBe('All supported molecular formats')
    setSessionLocale('zh-CN')
    expect(saveFormatLabel('mold')).toBe('分子设计文档（.mold）')
    expect(localizedOpenDocumentFilters()[0].name).toBe('所有支持的分子格式')
  })
})