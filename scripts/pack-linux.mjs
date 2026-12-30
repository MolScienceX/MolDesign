import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { build, Platform, Arch } from 'electron-builder'

const require = createRequire(import.meta.url)
const yaml = createRequire(require.resolve('app-builder-lib'))('js-yaml')
const { version, devDependencies } = require('../package.json')
const base = yaml.load(readFileSync('shells/electron/electron-builder.yml', 'utf8'))
if (process.env.MOLDESIGN_BUILD_DIAGNOSTICS === '1') throw new Error('Linux packaging requires a production build')
const output = 'release/linux'
const zip = process.env.MOLDESIGN_LINUX_ELECTRON_ZIP
const filename = `electron-v${devDependencies.electron}-linux-x64.zip`
if (zip) {
  const expected = require('electron/checksums.json')[filename]
  const hash = createHash('sha256').update(readFileSync(zip)).digest('hex')
  if (hash !== expected) throw new Error(`Checksum mismatch for ${filename}`)
}

await build({
  targets: Platform.LINUX.createTarget('dir', Arch.x64),
  publish: 'never',
  config: {
    appId: base.appId,
    productName: base.productName,
    files: base.files,
    directories: { output },
    ...(zip ? { electronDist: path.resolve(zip) } : {}),
    linux: { executableName: 'moldesign', category: 'Science' },
    extraResources: [
      ...base.extraResources.filter(({ to, from }) => to.startsWith('licenses/') || from.startsWith('dist/renderer')),
      { from: 'resources/icon-preview.png', to: 'icon.png' },
    ],
  },
})
const windows = process.platform === 'win32'
const command = windows ? 'wsl.exe' : '/bin/bash'
const args = windows ? ['-d', 'Ubuntu', '--exec', '/bin/bash'] : []
// Run dpkg and tar on a Linux filesystem so links, owner and sandbox modes survive.
const result = spawnSync(command, [...args, '-s', '--', version, output], {
  input: readFileSync('scripts/pack-linux.sh', 'utf8').replaceAll('\r\n', '\n'),
  stdio: ['pipe', 'inherit', 'inherit'],
})
if (result.error) throw result.error
if (result.status !== 0) throw new Error('Linux package assembly failed')
