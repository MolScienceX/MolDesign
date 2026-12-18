import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { root } from './source-files.mjs'

const env = { ...process.env, MOLDESIGN_BUILD_DIAGNOSTICS: '1' }
delete env.ELECTRON_RUN_AS_NODE
const vite = path.join(root, 'node_modules/electron-vite/bin/electron-vite.js')
execFileSync(process.execPath, ['scripts/verify-native.mjs'], { cwd: root, stdio: 'inherit', env })
execFileSync(process.execPath, [vite, 'build', '--config', 'shells/electron/electron.vite.config.ts'], { cwd: root, stdio: 'inherit', env })

const target = path.join(root, 'dist-test')
const { name, version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name, version, main: 'main/index.js' }))
const resources = path.join(target, 'resources')
if (!existsSync(resources)) symlinkSync(path.join(root, 'resources'), resources, 'junction')
console.log('Electron diagnostic app: dist-test')
