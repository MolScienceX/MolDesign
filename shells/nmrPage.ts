import { bootstrap, predictionFrame } from '../shared/predictionFrame'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { build, type Plugin } from 'vite'
import { archiveName, manifest, members, verifyArchive } from '../shared/officialArchive'

const directory = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(directory, '../packages/MolSpect-NMR-offline')
const resource = (file: string) => readFileSync(path.join(root, 'nmr-data', file))
const notice = (file: string) => readFileSync(path.resolve(directory, '../build', file))

async function independent(entry: string, plugins: Plugin[], version: string) {
  const result = await build({
    configFile: false, root, publicDir: false, logLevel: 'error', plugins,
    oxc: { jsx: { development: false } },
    define: {
      __NMR_RELEASE_VERSION__: JSON.stringify(version),
      __NMR_LICENSE__: JSON.stringify(resource('NMRShiftDB-DATA-LICENSE.txt').toString('utf8')),
      'process.env.NODE_ENV': '"production"',
    },
    build: { write: false, lib: { entry: path.join(root, entry), name: 'MolSpect', formats: ['iife'] } },
  })
  if ('close' in result) throw new Error('Unexpected watcher')
  const output = (Array.isArray(result) ? result[0] : result).output
  if (output.length !== 1 || output[0].type !== 'chunk') throw new Error('Unexpected NMR resource')
  return output[0].code.replaceAll('\r\n', '\n')
}

function pin(data: Uint8Array) {
  return { size: data.byteLength, sha256: createHash('sha256').update(data).digest('hex') }
}

export async function buildOfficialPackage(shim: Plugin, version: string = manifest.version) {
  const identity = { ...manifest, version }
  const code = (await independent('view/page.tsx', [], version)).replace(/<\/script/gi, '<\\/script')
  const hash = createHash('sha256').update(code).digest('base64')
  const style = readFileSync(path.join(root, 'view/view.css'), 'utf8')
  const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; connect-src 'none'`
  const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${style}</style><div id="root"></div><script>${code}</script>`
  const files = {
    'manifest.json': strToU8(JSON.stringify(identity)),
    'predict.js': strToU8(await independent('predict.worker.ts', [shim], version)),
    'molspect.html': strToU8(page),
    'h1.hose.json': resource('h1.hose.json'),
    'c13.hose.json': resource('c13.hose.json'),
    'NMRShiftDB-DATA-LICENSE.txt': resource('NMRShiftDB-DATA-LICENSE.txt'),
    'NMR-DATA.md': resource('README.md'),
    'NMR-MIT.txt': notice('NMR-MIT.txt'),
    'THIRD_PARTY_NOTICES.txt': notice('THIRD_PARTY_NOTICES.txt'),
  }
  // No compression for local use. Avoid inflating both libraries on each load.
  const bytes = zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) })
  const pins = { ...pin(bytes), members: Object.fromEntries(members.map(name => [name, pin(files[name])])) }
  await verifyArchive(bytes, pins, identity)
  return { bytes, pins, hash }
}

export function nmrPage(shim: Plugin, metadataOnly = false): Plugin {
  let pending: ReturnType<typeof buildOfficialPackage> | undefined
  const get = () => pending ??= buildOfficialPackage(shim)
  const sandboxHash = createHash('sha256').update(bootstrap).digest('base64')
  const metadata: Plugin = {
    name: 'molspect-package-pins',
    async config() {
      return { define: { __PREDICTION_FRAME__: JSON.stringify(predictionFrame(sandboxHash)), __OFFICIAL_PACKAGE__: JSON.stringify((await get()).pins) } }
    },
  }
  if (metadataOnly) return metadata
  return {
    ...metadata,
    name: 'molspect-isolated-view',
    async transformIndexHtml(html) {
      return html.replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'wasm-unsafe-eval' 'sha256-" + (await get()).hash + "' 'sha256-" + sandboxHash + "'")
    },
    configureServer(server) {
      server.middlewares.use('/' + archiveName, (_req, res, next) => {
        void get().then(({ bytes }) => {
          res.setHeader('Content-Type', 'application/zip')
          res.setHeader('Cache-Control', 'no-store')
          res.end(bytes)
        }).catch(next)
      })
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: archiveName, source: (await get()).bytes })
    },
  }
}
