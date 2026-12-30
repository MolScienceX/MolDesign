import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import ts from 'typescript'

const adapter = 'packages/core/src/ketcher/'
const read = (file: string) => readFileSync(file, 'utf8')
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = directory + '/' + entry.name
    if (entry.isDirectory()) {
      return ['node_modules', 'dist', 'dist-test', 'dist-web', '.vite'].includes(entry.name)
        || file === 'tests/contract' || file + '/' === adapter ? [] : sources(file)
    }
    return /\.[cm]?[jt]sx?$|\.css$/.test(file) ? [file] : []
  })
}

// 基于锁文件追踪上游依赖，项目自己声明的共享依赖（如 React）不算上游私有包。
function upstreamPackages() {
  type Entry = { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
  const packages: Record<string, Entry> = JSON.parse(read('package-lock.json')).packages
  const own = JSON.parse(read('package.json'))
  const shared = new Set(Object.keys({ ...own.dependencies, ...own.devDependencies }))
  const names = new Set(['ketcher-core', 'ketcher-react', 'ketcher-standalone'])
  const visited = new Set<string>()
  function visit(key: string) {
    if (visited.has(key) || !packages[key]) return
    visited.add(key)
    const pkg = packages[key]
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      if (!shared.has(dep)) names.add(dep)
      let parent = key
      while (parent && !packages[parent + '/node_modules/' + dep]) {
        parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/node_modules/')))
      }
      visit((parent ? parent + '/' : '') + 'node_modules/' + dep)
    }
  }
  for (const name of [...names]) visit('node_modules/' + name)
  return names
}
const upstream = upstreamPackages()
const names = new Set([
  'ACS_STYLE_DEFAULT_SETTINGS', 'CoordinateTransformation', 'ElementColor', 'Elements', 'Generics',
  'Icon', 'KetSerializer',
  'SupportedFormat', 'Vec2', 'exceedsMolfileV2000Limit', 'findStereoAtoms', 'getIconName',
  'GenericsType', 'Ketcher', 'Struct', 'ButtonsConfig', 'IconName',
])
function inspect(file: string, source: string) {
  const forbidden: string[] = []
  const symbols: Record<string, number> = {}
  const locals = new Map<string, string>()
  const services = new Set(['editorService'])
  const captures = new Set<string>()
  let gets = 0
  let chained = 0
  let direct = 0
  let reads = 0
  const check = (raw: string) => {
    const spec = raw.replaceAll('\\', '/').replace(/^node_modules\//, '').split('/node_modules/').at(-1)!.split(/[?#]/)[0]
    const pkg = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
    if ((!isBuiltin(raw) && upstream.has(pkg)) || /^ketcher-/.test(pkg) || pkg === 'indigo-ketcher') forbidden.push(raw)
  }
  if (file.endsWith('.css')) {
    for (const match of source.matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)/g)) check(match[1])
  } else {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const loaders = new Set<string>()
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)
        && node.initializer.expression.getText().endsWith('createRequire')) loaders.add(node.name.getText())
      if (ts.isVariableDeclaration(node) && node.initializer && services.has(node.initializer.getText())) services.add(node.name.getText())
      if (ts.isStringLiteralLike(node)) {
        const parent = node.parent
        if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)
          || (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent))
          || (ts.isCallExpression(parent) && parent.arguments[0] === node &&
            /^(?:import|require|.*[.]resolve|.*[.]mock|.*[.]doMock|.*[.]importActual)$/.test(parent.expression.getText()))
          || (ts.isCallExpression(parent) && parent.arguments[0] === node && ts.isIdentifier(parent.expression)
            && loaders.has(parent.expression.text))
          || ((ts.isNewExpression(parent) || ts.isCallExpression(parent)) && node.text.includes('node_modules/'))) check(node.text)
        if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword)) {
          const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), node.text)).replace(/\.[jt]sx?$/, '')
          if (!file.startsWith('tests/') && resolved === adapter + 'testFixtures') forbidden.push(node.text)
          if (resolved === adapter.slice(0, -1) || resolved === adapter + 'index' || resolved === adapter + 'editorService') {
            const list = ts.isImportDeclaration(parent) ? parent.importClause?.namedBindings : ts.isExportDeclaration(parent) ? parent.exportClause : undefined
            if (list && (ts.isNamedImports(list) || ts.isNamedExports(list))) {
              for (const item of list.elements) {
                const name = (item.propertyName ?? item.name).text
                if (name === 'editorService') services.add(item.name.text)
                if (names.has(name)) {
                  symbols[name] = (symbols[name] ?? 0) + 1
                  locals.set(item.name.text, name)
                }
              }
            } else if (resolved !== adapter + 'editorService' && file !== 'tests/unit/ketcherSurface.test.ts') forbidden.push(node.text + ' *')
          }
        }
      }
      if (ts.isIdentifier(node) && locals.has(node.text) && !ts.isImportSpecifier(node.parent)) {
        symbols[locals.get(node.text)!]++
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const key = ts.isPropertyAccessExpression(node) ? node.name.text : node.argumentExpression.getText().replace(/['"]/g, '')
        if (key === 'get' && services.has(node.expression.getText())) {
          gets++
          let outer = node.parent
          if (ts.isCallExpression(outer)) outer = outer.parent
          while (ts.isNonNullExpression(outer) || ts.isParenthesizedExpression(outer)) outer = outer.parent
          if (ts.isPropertyAccessExpression(outer) || ts.isElementAccessExpression(outer)) chained++
          if (ts.isVariableDeclaration(outer)) captures.add(outer.name.getText())
        }
        const receiver = node.expression.getText().replace(/!$/, '')
        if (captures.has(receiver)) reads++
        if (key === 'ketcher' && (file.startsWith('tests/') ? /(?:^|\.)adapter$/.test(receiver) : !receiver.endsWith('.generator'))) direct++
      }
      if (ts.isBindingElement(node)) {
        const key = (node.propertyName ?? node.name).getText()
        if (key === 'ketcher' && (!file.startsWith('tests/') || node.parent.parent.getText().includes('.adapter'))) direct++
        if (key === 'get' && services.has(node.parent.parent.getLastToken()?.getText() ?? '')) gets++
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
  }
  return { forbidden, symbols: Object.entries(symbols).sort().map(([name, count]) => name + ':' + count).join(' '), gets, chained, reads, direct }
}

function inventory() {
  const violations: string[] = []
  const imports: Record<string, string> = {}
  const editor: Record<string, number[]> = {}
  const access: Record<string, number> = {}
  for (const file of ['packages', 'shells', 'shared', 'tests', 'scripts'].flatMap(sources)) {
    const key = file.replace(/^packages\/core\/src\//, '')
    const { forbidden, symbols, gets, chained, reads, direct } = inspect(file, read(file))
    for (const name of forbidden) violations.push(file + ': ' + name)
    if (symbols) imports[key] = symbols
    if (gets) editor[key] = [gets, chained, reads]
    if (direct) access[key] = direct
  }
  return { violations, imports, editor, access }
}

// 名字后的数包括导入本身和引用。收口时同步删除，不能用总数抵消文件间的迁移。
const allowedImports = {
  'components/canvas/BracketLayer.tsx': 'CoordinateTransformation:3 Vec2:7',
  'components/canvas/ElementPickerPopover.tsx': 'ElementColor:2 Elements:2 Generics:2 GenericsType:2',
  'components/canvas/EquipmentLayer.tsx': 'CoordinateTransformation:3 Vec2:7',
  'components/canvas/ErrorMarkLayer.tsx': 'CoordinateTransformation:2 Vec2:4',
  'components/canvas/GridLayer.tsx': 'CoordinateTransformation:3',
  'components/canvas/PlateLayer.tsx': 'CoordinateTransformation:3 Vec2:10',
  'components/commands/ToolPanels.tsx': 'ElementColor:2',
  'components/dialogs/PerspectiveDialog.tsx': 'Vec2:2',
  'components/shell/ShellIcon.tsx': 'Icon:2 IconName:2 getIconName:2',
  'services/canvas/atomLabels.ts': 'Elements:2 Generics:2',
  'services/commands/commandRegistry.ts': 'SupportedFormat:2',
  'services/commands/toolCatalog.ts': 'findStereoAtoms:2',
  'services/contextMenu/contextMenuActions.ts': 'SupportedFormat:2',
  'services/contextMenu/contextMenuService.ts': 'CoordinateTransformation:3 Vec2:3',
  'services/document/documentHistoryCoordinator.ts': 'Struct:2',
  'services/document/documentStore.ts': 'Ketcher:2',
  'services/document/documentTabs.ts': 'Ketcher:3',
  'services/document/presentationIds.ts': 'KetSerializer:3 Struct:6',
  'services/office/officeService.ts': 'KetSerializer:2 SupportedFormat:6 exceedsMolfileV2000Limit:2',
  'types/ketcher.d.ts': 'Ketcher:2',
  'tests/unit/documentStyle.test.ts': 'ACS_STYLE_DEFAULT_SETTINGS:3',
  'tests/unit/editorOptions.test.ts': 'Ketcher:2',
  'tests/unit/hitTest.test.ts': 'Ketcher:2'
}
// [取当前编辑器，紧接着读属性，先保存到变量再读属性]。
const allowedGet = {
  'App.tsx': [7, 6, 0],
  'components/canvas/BracketLayer.tsx': [1, 0, 1],
  'components/canvas/ChargeControl.tsx': [2, 0, 0],
  'components/canvas/EquipmentLayer.tsx': [1, 0, 3],
  'components/canvas/ErrorMarkLayer.tsx': [2, 2, 0],
  'components/canvas/GridLayer.tsx': [2, 2, 0],
  'components/canvas/PlateLayer.tsx': [1, 0, 5],
  'hooks/useExperimentalMarquee.ts': [1, 0, 0],
  'hooks/useRenderViewport.ts': [2, 2, 0],
  'services/commands/toolCatalog.ts': [1, 0, 1],
  'services/contextMenu/contextMenuService.ts': [4, 4, 0],
  'services/document/autosave.ts': [2, 0, 0],
  'services/document/crashRecovery.ts': [1, 0, 1],
  'services/document/documentArrangement.ts': [1, 0, 3],
  'services/document/documentClear.ts': [1, 0, 1],
  'services/document/documentHistoryCoordinator.ts': [1, 1, 0],
  'services/document/documentLifecycle.ts': [2, 0, 1],
  'services/document/documentPersistence.ts': [5, 4, 1],
  'services/document/documentService.ts': [5, 4, 0],
  'services/document/documentTabs.ts': [1, 1, 0],
  'services/document/reactionMapping.ts': [3, 0, 1],
  'services/export/imageService.ts': [1, 0, 1],
  'services/office/officeService.ts': [4, 0, 0],
  'services/office/oleDocumentService.ts': [1, 1, 0],
  'services/template/templateService.ts': [1, 0, 0],
  'tests/unit/officeSnapshotContainer.test.ts': [1, 1, 0]
}
// 包括解构和下标访问。测试替身与真实会话分开列。
const allowedAccess = {
  'scripts/verify-diagnostic-surface.mjs': 3,
  'tests/unit/documentChemicalProperties.test.ts': 3
}

describe('Ketcher 单一进口', () => {
  const actual = inventory()

  it('只允许适配层和上游契约测试直接加载上游及其私有依赖', () => {
    expect(actual.violations).toEqual([])
  })

  it('每个文件接触的类、类型和编辑器取用只减不增', () => {
    expect(actual.imports).toEqual(allowedImports)
    expect(actual.editor).toEqual(allowedGet)
    expect(actual.access).toEqual(allowedAccess)
  })

  it('拦截类型、样式、副路径、重新导出、动态导入及 Node 解析', () => {
    const sample = inspect('packages/core/src/example.ts', `
      import type { Ketcher } from 'ketcher-core'
      import 'ketcher-react/dist/index.css'
      export * from 'ketcher-standalone'
      const load = createRequire('file:///test')
      load.resolve('indigo-ketcher/binaryWasmNoRender')
      load('indigo-ketcher')
      require('indigo-ketcher')
      import('indigo-ketcher')
      type X = import('ketcher-core').Struct
    `)
    expect(sample.forbidden).toHaveLength(8)
    expect(inspect('x.css', '@import "ketcher-react/dist/index.css";').forbidden).toHaveLength(1)
  })

  it('改名、重复取用、可选链和解构不绕过清单', () => {
    const sample = inspect('packages/core/src/example.ts', `
      import { Vec2 as V, editorService as service } from './ketcher'
      new V(); new V()
      service.get()?.editor
      const alias = service
      const current = alias['get']()
      current.editor
      const { ketcher: instance } = session.adapter
      session.adapter?.['ketcher']
    `)
    expect(sample).toMatchObject({ symbols: 'Vec2:3', gets: 2, chained: 1, reads: 1, direct: 2 })
  })
})

// 适配层交到目录外的东西。用类型检查器读每个导出的签名，换写法、换文件或靠类型推断都绕不过。
// 索引原样转交的名字由 ketcherSurface.test.ts 的白名单管，这里不重复列。
function adapterSurface() {
  const files = readdirSync(adapter).filter(name => /\.tsx?$/.test(name) && name !== 'testFixtures.ts').map(name => adapter + name)
  const config = ts.readConfigFile('packages/core/tsconfig.json', ts.sys.readFile).config
  const options = ts.convertCompilerOptionsFromJson(config.compilerOptions, 'packages/core').options
  const program = ts.createProgram(files, { ...options, noEmit: true, skipLibCheck: true })
  const checker = program.getTypeChecker()
  const origin = (symbol: ts.Symbol | undefined) => symbol?.declarations?.[0]?.getSourceFile().fileName.split(path.sep).join('/') ?? ''
  const foreign = (symbol: ts.Symbol | undefined) => {
    const pkg = origin(symbol).match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]
    return pkg && (upstream.has(pkg) || /^ketcher-/.test(pkg)) ? pkg + ':' + symbol!.getName() : undefined
  }
  // 自己定义的对象和函数类型要往里看四层，例如 { ketcher: Ketcher } 和 (editor: Ketcher) => void。
  function mentions(type: ts.Type, depth = 0, seen = new Set<ts.Type>()): string | undefined {
    if (seen.has(type)) return
    seen.add(type)
    const hit = foreign(type.aliasSymbol) ?? foreign(type.getSymbol())
    if (hit) return hit
    const parts = type.isUnionOrIntersection() ? type.types
      : [...checker.getTypeArguments(type as ts.TypeReference), ...(type.aliasTypeArguments ?? [])]
    for (const part of parts) {
      const inner = mentions(part, depth, seen)
      if (inner) return inner
    }
    // Pick<上游类型, …> 这类映射类型没有自己的名字，看它的成员来自哪里。
    if ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped) return type.getProperties().map(foreign).find(Boolean)
    if (depth >= 4 || origin(type.getSymbol()).includes('/node_modules/')) return
    for (const signature of type.getCallSignatures()) {
      const inner = mentions(checker.getReturnTypeOfSignature(signature), depth + 1, seen)
        ?? signature.getParameters().map(p => mentions(checker.getTypeOfSymbol(p), depth + 1, seen)).find(Boolean)
      if (inner) return inner
    }
    if (!(type.flags & ts.TypeFlags.Object)) return
    for (const property of type.getProperties()) {
      const inner = mentions(checker.getTypeOfSymbol(property), depth + 1, seen)
      if (inner) return inner
    }
  }
  const entries: string[] = []
  const callable = (name: string, type: ts.Type) => {
    for (const signature of [...type.getCallSignatures(), ...type.getConstructSignatures()]) {
      const result = type.getConstructSignatures().includes(signature) ? undefined : mentions(checker.getReturnTypeOfSignature(signature))
      if (result) entries.push(name + ' -> ' + result)
      for (const parameter of signature.getParameters()) {
        const input = mentions(checker.getTypeOfSymbol(parameter))
        if (input) entries.push(name + '(' + parameter.getName() + ') ' + input)
      }
    }
  }
  const members = (name: string, type: ts.Type) => {
    for (const member of type.getProperties()) {
      const declaration = member.declarations?.[0]
      if (!declaration || origin(member).includes('/node_modules/') || member.getName().startsWith('_')
        || ts.getCombinedModifierFlags(declaration) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue
      const memberType = checker.getTypeOfSymbol(member)
      if (memberType.getCallSignatures().length) callable(name + '.' + member.getName(), memberType)
      else {
        const value = mentions(memberType)
        if (value) entries.push(name + '.' + member.getName() + ' : ' + value)
      }
    }
  }
  for (const file of files) {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file)!)
    for (const exported of module ? checker.getExportsOfModule(module) : []) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
      const name = file.slice(adapter.length) + ':' + exported.getName()
      if (origin(symbol).includes('/node_modules/')) {
        if (!file.endsWith('/index.ts')) entries.push(name + ' = ' + (foreign(symbol) ?? 'upstream'))
        continue
      }
      // 索引只是转手，自己的导出在定义它的文件里列一次。
      if (!origin(symbol).endsWith(file)) continue
      if (symbol.flags & ts.SymbolFlags.Class) {
        callable(name, checker.getTypeOfSymbol(symbol))
        members(name, checker.getDeclaredTypeOfSymbol(symbol))
      } else if (symbol.flags & ts.SymbolFlags.Value) {
        const type = checker.getTypeOfSymbol(symbol)
        if (type.getCallSignatures().length) callable(name, type)
        else if (foreign(type.aliasSymbol) ?? foreign(type.getSymbol())) entries.push(name + ' : ' + mentions(type))
        else members(name, type)
      } else {
        const shape = mentions(checker.getDeclaredTypeOfSymbol(symbol))
        if (shape) entries.push(name + ' : ' + shape)
      }
    }
  }
  return entries.sort()
}

// 依赖 Ketcher 页面结构的写法：它的测试标识、样式模块的类名、画出来的图上的属性，以及从编辑器宿主往里选的选择器。
// 只认这几种已知的记号。`closest('[data-ketcher-editor]')` 只判断事件是否落在编辑器里，不算。
const pageMarkers = /ketcher-canvas|-module_|data-(?:atomid|bondid|sgroupid)|\[data-ketcher-editor\]\s*[>[\w.#*:]/
function pageStructure(file: string, source: string) {
  if (file.endsWith('.css')) return source.split('\n').filter(line => /ketcher|-module_/i.test(line)).length
  let count = 0
  const visit = (node: ts.Node) => {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) && pageMarkers.test(node.text)) count++
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true))
  return count
}

// 格式：文件:导出[.成员]，后面是 -> 返回值、(参数) 或 : 值本身，再后面是它带出来的上游类型。
const allowedSurface = [
  'MountedEditor.tsx:MountedEditor(__0) ketcher-core:Ketcher',
  'chargeLayout.ts:layoutCharges(render) ketcher-core:Render',
  'chemicalPropertiesRequest.ts:ChemicalPropertiesContext : ketcher-core:Ketcher',
  'chemicalPropertiesRequest.ts:ChemicalPropertiesRequestOptions : ketcher-core:Ketcher',
  'chemicalPropertiesRequest.ts:createChemicalPropertiesRequest(options) ketcher-core:Ketcher',
  'editorAdapter.ts:EditorAdapter(ketcher) ketcher-core:Ketcher',
  'editorAlignment.ts:arrangeObjects -> ketcher-core:Action',
  'editorAlignment.ts:arrangeObjects(ketcher) ketcher-core:Ketcher',
  'editorCheck.ts:checkStructure -> ketcher-core:CheckResult',
  'editorCheck.ts:checkStructure(ketcher) ketcher-core:Ketcher',
  'editorCheck.ts:getMoleculeProperties -> ketcher-core:CalculateResult',
  'editorCheck.ts:getMoleculeProperties(ketcher) ketcher-core:Ketcher',
  'editorClipboard.ts:clipboardTarget(host) ketcher-core:Ketcher',
  'editorClipboard.ts:copyInternal(host) ketcher-core:Ketcher',
  'editorClipboard.ts:pasteInternal(host) ketcher-core:Ketcher',
  'editorClipboard.ts:pasteKet(ketcher) ketcher-core:Ketcher',
  'editorClipboard.ts:selectionSubset -> ketcher-core:Struct',
  'editorClipboard.ts:selectionSubset(ketcher) ketcher-core:Ketcher',
  'editorOptions.ts:applyEditorOptions(ketcher) ketcher-core:Ketcher',
  'editorOptions.ts:applyLayoutSettings(ketcher) ketcher-core:Ketcher',
  'editorService.ts:editorService.applyStructureSnapshot(struct) ketcher-core:Struct',
  'editorService.ts:editorService.checkStructure -> ketcher-core:CheckResult',
  'editorService.ts:editorService.clientPointToModel -> ketcher-core:Vec2',
  'editorService.ts:editorService.emptyStruct -> ketcher-core:Struct',
  'editorService.ts:editorService.formatKet(format) ketcher-core:SupportedFormat',
  'editorService.ts:editorService.get -> ketcher-core:Ketcher',
  'editorService.ts:editorService.getMoleculeProperties -> ketcher-core:CalculateResult',
  'editorService.ts:editorService.init(ketcher) ketcher-core:Ketcher',
  'editorService.ts:editorService.setMolecule(options) ketcher-core:SetMoleculeOptions',
  'editorService.ts:editorService.setProjectedAtomPositions(points) ketcher-core:Vec2',
  'editorService.ts:editorService.structureSnapshot -> ketcher-core:Struct',
  'editorTransform.ts:flipSelection(host) ketcher-core:Ketcher',
  'editorTransform.ts:rotateSelection(host) ketcher-core:Ketcher',
  'hitTest.ts:findBondIdAtEvent(editor) ketcher-core:Editor',
  'hitTest.ts:findStructureItemAtEvent(editor) ketcher-core:Editor',
  'isotopeComposition.ts:IsotopeCompositionService : ketcher-core:check',
  'isotopeComposition.ts:getIsotopeComposition(service) ketcher-core:check',
  'isotopeTarget.ts:getIsotopeTarget(editor) ketcher-core:Editor',
  'renderOptions.ts:convertRenderOptions -> ketcher-core:RenderOptions',
  'sessionChemistry.ts:calculateFormula(session) ketcher-core:Ketcher',
  'sessionChemistry.ts:connectSessionProperties(read) ketcher-core:Ketcher',
  'sessionChemistry.ts:watchSelectedMolecule(session) ketcher-core:Ketcher',
  'sessionOperations.ts:bindInstance(instance) ketcher-core:Ketcher',
  'sessionOperations.ts:matchesInstance(editor) ketcher-core:Ketcher',
  'sessionOperations.ts:matchesInstance(instance) ketcher-core:Ketcher',
  'sessionOperations.ts:restoreProjection(instance) ketcher-core:Ketcher',
  'structServicePool.ts:StructServicePool.borrow -> ketcher-core:StructService',
  'structServicePool.ts:StructServicePool.borrow(create) ketcher-core:StructService',
  'structServicePool.ts:StructServicePool.provider : ketcher-standalone:StandaloneStructServiceProvider',
]
const allowedPage = {
  'components/canvas/InlineTextEditor.tsx': 1,
  'services/contextMenu/contextMenuService.ts': 4,
  'styles/app-shell.css': 7,
  'styles/editor-layout.css': 8,
}

describe('适配层对外只给自己定义的操作和数据', () => {
  it('交出去的上游类型逐项列出，只减不增', () => {
    expect(adapterSurface()).toEqual(allowedSurface)
  }, 120_000)

  it('目录外依赖 Ketcher 页面结构的地方只减不增', () => {
    const actual: Record<string, number> = {}
    for (const file of ['packages', 'shells', 'shared'].flatMap(sources)) {
      const count = pageStructure(file, read(file))
      if (count) actual[file.replace(/^packages\/core\/src\//, '')] = count
    }
    expect(actual).toEqual(allowedPage)
  }, 60_000)

  it('页面结构的记号能认出来，判断事件落点的写法不算', () => {
    expect(pageStructure('a.css', '.x [data-ketcher-editor] > div {}\n.y {}\n[class*="App-module_app"] {}')).toBe(2)
    expect(pageStructure('a.ts', [
      "el.closest('[data-ketcher-editor]')",
      "el.closest('[data-ketcher-editor], .mold-bracket-layer')",
      "el.querySelector('[data-ketcher-editor] svg')",
      "el.querySelector('[data-testid=ketcher-canvas]')",
      'el.querySelector(`[data-bondid="${id}"]`)',
      "el.dataset.testid = 'ketcher-canvas'",
    ].join('\n'))).toBe(4)
  })
})
