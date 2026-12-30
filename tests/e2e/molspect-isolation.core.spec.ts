import path from 'node:path'
import { test, expect } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

test('sandbox blocks storage and connections, stops on removal and timeout', async ({}, info) => {
  test.skip(info.project.name !== 'web', 'Imports the real frame transport from the development server')
  test.setTimeout(150000)
  const { page } = await launchApp()
  const attempts: string[] = []
  await page.route('**/isolation-check', route => {
    attempts.push(route.request().url())
    return route.fulfill({ body: 'unexpected', headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  const base = '/@fs/' + path.resolve('packages/core/src/plugins').replaceAll('\\', '/') + '/'
  const result = await page.evaluate(async base => {
    const { openPredictionFrame } = await import(base + 'predictionTransport.ts') as typeof import('../../packages/core/src/plugins/predictionTransport')
    const run = (mode: 'check' | 'remove' | 'timeout') => new Promise<unknown>(resolve => {
      const finish = (value: unknown) => { session.close(); resolve(value) }
      const session = openPredictionFrame(() => finish('failed'))
      session.port.onmessage = event => finish(event.data)
      const script = `self.onmessage = async ({ data }) => {
        let storage = true
        try { indexedDB.open('isolation-check') } catch { storage = false }
        const allowed = url => fetch(url).then(() => true, () => false)
        postMessage([self.origin, storage, await allowed(data.target.local), await allowed(data.target.external)])
      }`
      const program = new TextEncoder().encode(mode === 'check' ? script : 'self.onmessage = () => {}')
      const database = new Uint8Array(1)
      const target = { local: location.origin + '/isolation-check', external: 'https://example.invalid/isolation-check' }
      session.port.postMessage({ kind: 'predict', id: 1, program, database, target }, [program.buffer, database.buffer])
      if (mode === 'remove') document.querySelector('iframe[title="MolSpect-NMR-offline calculation"]')!.remove()
    })
    const check = await run('check')
    const removed = await run('remove')
    const timeout = await run('timeout')
    return { check, removed, timeout, remaining: document.querySelectorAll('iframe[title="MolSpect-NMR-offline calculation"]').length }
  }, base)
  expect(result).toEqual({ check: ['null', false, false, false], removed: 'failed', timeout: 'failed', remaining: 0 })
  expect(attempts).toEqual([])
})
