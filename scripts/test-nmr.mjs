import { execFileSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve('packages/core/src/services/nmr')
const sources = readdirSync(path.join(root, 'src')).filter((name) => name.endsWith('.ts')).map((name) => `src/${name}`)
execFileSync(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), ...sources, '--outDir', 'dist-test', '--rootDir', 'src', '--module', 'commonjs', '--moduleResolution', 'node', '--target', 'es2020', '--esModuleInterop', '--skipLibCheck'], { cwd: root, stdio: 'inherit' })
writeFileSync(path.join(root, 'dist-test/package.json'), '{"type":"commonjs"}\n')
execFileSync(process.execPath, ['test/smoke.test.mjs'], { cwd: root, stdio: 'inherit' })
