import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const manifest = JSON.parse(readFileSync('resources/native-hashes.json', 'utf8'))
const inputsFile = 'resources/native-inputs.json'
const args = process.argv.slice(2)
const record = args.at(-1) === '--record-inputs'
if (record) args.pop()
const [mode, directory] = args
if ((args.length && (args.length !== 2 || !directory || !['--compare', '--package'].includes(mode))) ||
    (record && mode !== '--compare')) {
  throw new Error('用法：node scripts/verify-native.mjs [--compare <重建资源目录> [--record-inputs] | --package <包内资源目录>]')
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

// 除校验 EXE 本身，还应发现源码变更后误用一整套旧 EXE 和旧哈希清单。
function collectInputs(dir, result) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = dir + '/' + entry.name
    if (entry.isDirectory()) {
      if (!['out', 'obj', 'bin', '.vs'].includes(entry.name)) collectInputs(file, result)
    } else if (/\.(cpp|c|h|hpp|inl|cs|rc|idl)$/i.test(entry.name) || /^build(?:-native)?\.(cmd|ps1)$/i.test(entry.name)) {
      // 不因 Git 的工作树换行设置产生误报。
      result[file] = digest(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'))
    }
  }
}

const office = 'office/MolDesign.Office.exe'
const arches = ['Win32', 'x64']
const ole = arches.map(arch => 'ole/' + arch + '/MolDesign.Ole')
const packaged = [office, ...ole.map(prefix => prefix + '.exe')]
const distributed = [office, ...ole.flatMap(prefix =>
  ['', 'ObjectLifecycleTests', 'SmokeTests', 'StorageInspect', 'StorageTransactionTests'].map(name => prefix + name + '.exe'))]

function checkFiles(root, files) {
  const errors = []
  for (const file of files) {
    const target = path.join(root, file)
    const expected = manifest['resources/' + file]
    if (!expected) {
      errors.push('原生清单缺项：' + file)
      continue
    }
    let bytes
    try {
      bytes = readFileSync(target)
    } catch (error) {
      errors.push(`原生组件读取失败：${target} (${error.code})`)
      continue
    }
    if (digest(bytes) !== expected) errors.push('原生组件哈希不一致：' + target)
    const pe = bytes.length >= 64 ? bytes.readUInt32LE(0x3c) : 0
    const machine = file.startsWith('ole/Win32/') ? 0x14c : 0x8664
    if (pe < 64 || pe + 6 > bytes.length || bytes.readUInt16LE(0) !== 0x5a4d ||
        bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(pe + 4) !== machine) {
      errors.push('原生组件架构错误：' + target)
    }
  }
  if (errors.length) {
    if (mode === '--compare') errors.push('重建出现差异时请核对工具链版本和确定性参数，见 README.md。')
    throw new Error(errors.join('\n'))
  }
}

if (Object.keys(manifest).length !== distributed.length) throw new Error('原生清单需覆盖全部分发文件')
checkFiles('resources', distributed)
if (mode) {
  if (realpathSync(directory) === realpathSync('resources')) throw new Error('请指定独立的资源目录')
  checkFiles(directory, mode === '--package' ? packaged : distributed)
}

const current = {}
for (const dir of ['native/office', 'native/ole']) collectInputs(dir, current)
for (const file of distributed) current['resources/' + file] = manifest['resources/' + file]
const keys = Object.keys(current).sort()
if (record) {
  writeFileSync(inputsFile, JSON.stringify(current, keys, 2) + '\n')
  console.log('已登记原生源码与分发文件，请复核变更并运行双架构测试。')
} else {
  const saved = JSON.parse(readFileSync(inputsFile, 'utf8'))
  const changes = [...new Set([...keys, ...Object.keys(saved)])].filter(key => current[key] !== saved[key])
  if (changes.length) {
    throw new Error('原生源码与分发记录不符，请按 README.md 重建复核：\n' + changes.join('\n'))
  }
}
console.log(`原生源码与 ${distributed.length} 个分发文件校验通过` +
  (mode ? (mode === '--package' ? '，包内 3 个运行组件匹配' : '，独立重建文件匹配') : ''))
