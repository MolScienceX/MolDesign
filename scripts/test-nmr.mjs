import { execFileSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve('packages/MolSpect-NMR-offline')
const engine = path.resolve('packages/MolSpect-NMR-offline/src')
const sources = readdirSync(engine).filter((name) => name.endsWith('.ts')).map((name) => path.join(engine, name))
execFileSync(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), ...sources, '--outDir', 'dist-test', '--rootDir', engine, '--module', 'commonjs', '--moduleResolution', 'node', '--target', 'es2020', '--esModuleInterop', '--skipLibCheck'], { cwd: root, stdio: 'inherit' })
writeFileSync(path.join(root, 'dist-test/package.json'), '{"type":"commonjs"}\n')
execFileSync(process.execPath, ['test/smoke.test.mjs'], { cwd: root, stdio: 'inherit' })
