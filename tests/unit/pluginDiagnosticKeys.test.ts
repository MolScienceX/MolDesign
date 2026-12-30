import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'

// Run the real CLI with synthetic bundle reads in an isolated process.
// No generated output or source files are changed.
const cli = `
  import fs from 'node:fs'
  import path from 'node:path'
  import { syncBuiltinESMExports } from 'node:module'
  const relative = file => path.relative(process.cwd(), String(file)).split(path.sep).join('/')
  const asset = file => /^(dist|dist-web)\\//.test(relative(file))
  for (const [method, read] of Object.entries({
    existsSync: () => true,
    readdirSync: () => [],
    readFileSync: file => relative(file) === process.env.TARGET ? process.env.INJECT : 'clean',
  })) {
    const original = fs[method]
    fs[method] = (file, ...args) => asset(file) ? read(file) : original(file, ...args)
  }
  syncBuiltinESMExports()
  await import('./scripts/check-diagnostics-surface.mjs')
`
const daily = randomBytes(32).toString('base64')
const backup = randomBytes(32).toString('base64')
for (const target of ['dist/main/index.js', 'dist-web/index.html']) {
  for (const [name, value] of [['daily', daily], ['backup', backup], ['both', daily + ' ' + backup], ['clean', 'clean']]) {
    it('scans raw ' + name + ' with both keys configured in ' + target, () => {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', cli,
        'scripts/check-diagnostics-surface.mjs', 'production:both'], { encoding: 'utf8', env: {
        ...process.env, MOLDESIGN_PLUGIN_TEST_KEY: daily, MOLDESIGN_PLUGIN_TEST_BACKUP_KEY: backup,
        TARGET: target, INJECT: value,
      } })
      expect(result.status, result.stderr).toBe(name === 'clean' ? 0 : 1)
      if (name === 'clean') expect(result.stdout).toContain('production:both')
      else {
        expect(result.stderr).toContain(target)
        if (name !== 'backup') expect(result.stderr).toContain('plugin test public key')
        if (name !== 'daily') expect(result.stderr).toContain('plugin backup test public key')
        expect(result.stderr).not.toContain(daily)
        expect(result.stderr).not.toContain(backup)
      }
    })
  }
}
