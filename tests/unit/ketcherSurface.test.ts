import { readFileSync } from 'node:fs'
import ts from 'typescript'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as boundary from '../../packages/core/src/ketcher'
import * as editorAdapter from '../../packages/core/src/ketcher/editorAdapter'
import * as editorService from '../../packages/core/src/ketcher/editorService'
import * as editorClipboard from '../../packages/core/src/ketcher/editorClipboard'
import * as editorText from '../../packages/core/src/ketcher/editorText'
import * as editorTransform from '../../packages/core/src/ketcher/editorTransform'
import * as editorAlignment from '../../packages/core/src/ketcher/editorAlignment'
import * as editorCheck from '../../packages/core/src/ketcher/editorCheck'
import * as editorSelection from '../../packages/core/src/ketcher/editorSelection'
import * as editorCompatibility from '../../packages/core/src/ketcher/editorCompatibility'
import * as editorLocalization from '../../packages/core/src/ketcher/editorLocalization'
import * as renderOptions from '../../packages/core/src/ketcher/renderOptions'
import * as hitTest from '../../packages/core/src/ketcher/hitTest'

/**
 * 上游值导出的白名单（类型导出不产生运行时键，另由 typecheck 与 ketcher/index.ts 约束）。
 * 新增上游符号必须同时改这里和 ketcher/index.ts——这正是想保留的摩擦。
 */
const UPSTREAM_SURFACE = [
  'ACS_STYLE_DEFAULT_SETTINGS',
  'CoordinateTransformation',
  'ElementColor',
  'Elements',
  'Generics',
  'Icon',
  'KetSerializer',
  'SupportedFormat',
  'Vec2',
  'exceedsMolfileV2000Limit',
  'findStereoAtoms',
  'getIconName',
].sort()

const localModules = [
  editorAdapter, editorService, editorClipboard, editorText, editorTransform,
  editorAlignment, editorCheck, editorSelection, editorCompatibility,
  editorLocalization, renderOptions, hitTest,
]

describe('Ketcher 上游导出面', () => {
  it('不通过 export * 暴露上游包', () => {
    const indexSource = readFileSync(path.resolve('packages/core/src/ketcher/index.ts'), 'utf8')
    expect(/export\s+\*\s+from\s+['"]ketcher-/.test(indexSource)).toBe(false)
  })

  it('上游类型也只能按清单转交', () => {
    const source = readFileSync('packages/core/src/ketcher/index.ts', 'utf8')
    const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest)
    const types = file.statements.flatMap(statement => {
      if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier
        || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.startsWith('ketcher-')) return []
      if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) return ['*']
      return statement.exportClause.elements.filter(item => statement.isTypeOnly || item.isTypeOnly).map(item => item.name.text)
    })
    expect(types.sort()).toEqual(['ButtonsConfig', 'GenericsType', 'IconName', 'Ketcher', 'Struct'])
  })

  it('运行时上游符号与白名单完全一致', () => {
    const localKeys = new Set(localModules.flatMap((module) => Object.keys(module)))
    const upstreamKeys = Object.keys(boundary).filter((key) => !localKeys.has(key)).sort()
    expect(upstreamKeys).toEqual(UPSTREAM_SURFACE)
  })
})
