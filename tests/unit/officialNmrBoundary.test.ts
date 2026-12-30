import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, relative, dirname } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

function sources(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const path = root + '/' + entry.name
    if (entry.isDirectory()) return ['node_modules', 'dist', 'dist-test'].includes(entry.name) ? [] : sources(path)
    return /\.[cm]?[jt]sx?$/.test(path) ? [path] : []
  })
}
function imports(file: string) {
  return ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map(({ fileName }) =>
    fileName.startsWith('.') ? relative(process.cwd(), resolve(dirname(file), fileName)).replaceAll('\\', '/') : fileName)
}

it('official package and SDK sources can only reach their own files, public SDK or the existing chemistry library', () => {
  for (const root of ['packages/MolSpect-NMR-offline', 'packages/plugin-sdk/src']) {
    for (const file of sources(root)) {
      // Node-only database preparation and smoke tools never enter a runtime graph.
      if (/^packages\/MolSpect-NMR-offline\/(test|scripts)\//.test(file)) continue
      const source = readFileSync(file, 'utf8')
      expect(source, file).not.toMatch(/\b(?:desktopApi|ipcRenderer|fetch|XMLHttpRequest|WebSocket|importScripts)\b\s*[.(]|\bimport\s*\(\s*[^'"\s]/)
      for (const target of imports(file)) {
        if (target.startsWith(root + '/')) {
          expect(target.slice(root.length + 1), file).not.toMatch(/^(test|scripts)\//)
          continue
        }
        expect(root).toBe('packages/MolSpect-NMR-offline')
        if (file.startsWith('packages/MolSpect-NMR-offline/view/') && ['react', 'react-dom/client'].includes(target)) continue
        expect(['openchemlib-extended', 'packages/plugin-sdk/src'], file).toContain(target)
      }
    }
  }
})

it('no host source imports a predictor, result view, library or compatibility shim', () => {
  for (const root of ['packages/core/src', 'shells', 'shared']) {
    for (const file of sources(root)) {
      for (const dep of imports(file)) {
        expect(dep, file).not.toMatch(/MolSpect-NMR-offline|services\/nmr\/(?:src|nmrWorkerClient|nmr\.worker)|nmr-data\//)
      }
      if (file.startsWith('packages/core/src/')) {
        expect(readFileSync(file, 'utf8'), file).not.toMatch(/\b(?:LocalHoseProvider|generateSpectrum|NmrResultView|__ISOLATED_NMR__)\b/)
      }
    }
  }
  for (const path of ['public/nmr-data', 'services/nmr/src/index.ts', 'services/nmr/nmr.worker.ts',
    'services/nmr/nmrWorkerClient.ts', 'components/nmr/NmrResultView.tsx']) {
    expect(existsSync('packages/core/src/' + path), path).toBe(false)
  }
})

it('executes only the supplied bytes from a verified package', () => {
  const host = readFileSync('packages/core/src/plugins/officialNmr.ts', 'utf8')
  expect(host).not.toContain('new URL(')
  expect(host).not.toContain('new Worker(')
  const sandbox = readFileSync('shared/predictionFrame.ts', 'utf8')
  expect(sandbox).toContain('new Blob([input.program]')
  expect(sandbox).toContain("connect-src 'none'")
  expect(host).toContain('engineSha256 } = claim')
})

it('keeps plugin presentation, translated data credit and asset copy outside both shells', () => {
  expect(readFileSync('packages/core/src/styles/app-shell.css', 'utf8')).not.toMatch(/\.nmr-(footer|structure|spectrum|shift-label|peak-tooltip)\b/)
  for (const lang of ['zh-CN', 'en']) {
    expect(readFileSync('shared/locales/' + lang + '.ts', 'utf8')).not.toContain("'nmr.data'")
  }
  const builder = readFileSync('shells/electron/electron-builder.yml', 'utf8')
  expect(builder).toContain('!dist/renderer/MolSpect-NMR-offline.zip')
  expect(builder).toContain('from: dist/renderer/MolSpect-NMR-offline.zip')
})
