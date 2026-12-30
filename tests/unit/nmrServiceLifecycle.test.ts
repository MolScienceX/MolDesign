import { expect, it } from 'vitest'
import { fixture } from '../fixtures/officialArchive'

function run() {
  const db = fixture()
  const manager = db.start()
  const start = (id: string) => manager('one', { action: 'acquire', id, kind: 'window' })
  const release = (id: string) => manager('one', { action: 'release', id })
  return { db, manager, start, release }
}

it('two windows keep the package until the second window closes', async () => {
  const { db, manager, start, release } = run()
  await start('a')
  await start('b')
  expect((await manager('one', { action: 'remove' })).counts.window).toBe(2)
  expect((await release('a')).counts.window).toBe(1)
  expect(db.get().archive).toBeDefined()
  expect((await release('b')).mode).toBe('removed')
  expect(db.get().archive).toBeUndefined()
})

it('repeated release or release of an unknown id cannot decrement a live hold', async () => {
  const { start, release } = run()
  await start('a')
  await start('b')
  for (const id of ['a', 'a', 'missing']) expect((await release(id)).counts.window).toBe(1)
})

it('a late cleanup of the first attempt cannot release its retry', async () => {
  const { manager, release } = run()
  for (const id of ['win:0', 'win:1']) {
    await manager('one', { action: 'acquire', id, kind: 'calculation', nucleus: '13C' })
  }
  expect((await release('win:0')).counts.calculation).toBe(1)
  expect((await manager('one', { action: 'current', id: 'win:1' })).mode).toBe('enabled')
})

it('late failure after release cannot clear the newer task or deliver a revoked result', async () => {
  const { manager, release } = run()
  await manager('one', { action: 'acquire', id: 'old', kind: 'calculation' })
  await release('old')
  await manager('one', { action: 'acquire', id: 'now', kind: 'calculation' })
  await expect(manager('one', { action: 'current', id: 'old' })).rejects.toThrow()
  expect((await release('old')).counts.calculation).toBe(1)
  await manager('one', { action: 'revoke' })
  await expect(manager('one', { action: 'current', id: 'now' })).rejects.toThrow()
})
