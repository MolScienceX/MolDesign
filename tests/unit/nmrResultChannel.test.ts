import { expect, it, vi } from 'vitest'
import { createResultShelf } from '../../shared/transientResults'
import { openResultChannel } from '../../packages/core/src/components/nmr/resultChannel'

it('rejects wrong task, window, version, grant, request, extra fields and repeated return', async () => {
  const send = vi.fn()
  const channel = openResultChannel('snapshot', 'window', '0.1.0-trial.1', send)
  const request = channel.request('table')
  const packet = { ...send.mock.calls[0][0], content: 'δ\tppm' }
  for (const change of [{ task: 'other' }, { windowId: 'other' }, { version: 0 }, { grant: '' }, { packageVersion: 'wrong' },
    { request: 'other' }, { kind: 'svg' }, { path: 'x' }, { content: '文'.repeat(400000) }]) {
    expect(channel.receive({ ...packet, ...change })).toBe(false)
  }
  expect(packet.packageVersion).toBe('0.1.0-trial.1')
  expect(channel.receive(packet)).toBe(true)
  await expect(request).resolves.toBe(packet.content)
  expect(channel.receive(packet)).toBe(false)
  channel.close()
  await expect(channel.request('table')).rejects.toThrow()
})

it('expires a pending grant, refuses simultaneous exports, rejects late saves after close', async () => {
  vi.useFakeTimers()
  try {
    const send = vi.fn()
    const channel = openResultChannel('s', 'w', '0.1.0-trial.1', send)
    const pending = channel.request('svg')
    await expect(channel.request('svg')).rejects.toThrow()
    vi.advanceTimersByTime(15001)
    await expect(pending).rejects.toThrow()
    expect(channel.receive({ ...send.mock.calls[0][0], content: '<svg/>' })).toBe(false)
    const next = channel.request('svg')
    channel.close()
    await expect(next).rejects.toThrow()
    expect(channel.receive({ ...send.mock.calls[1][0], content: '<svg/>' })).toBe(false)
  } finally { vi.useRealTimers() }
})

it('keeps only three serialized results within 32 MiB, revokes immediately and expires at ten minutes', () => {
  vi.useFakeTimers()
  try {
    const shelf = createResultShelf()
    const grant = new AbortController()
    for (const id of ['a', 'b', 'c', 'd']) shelf.keep(id, { id }, grant.signal)
    expect(shelf.take('a')).toBeUndefined()
    expect(shelf.take('b')).toEqual({ id: 'b' })
    expect(shelf.take('b')).toBeUndefined()
    const other = new AbortController()
    shelf.keep('large', '分'.repeat(6000000), other.signal)
    shelf.keep('latest', '分'.repeat(6000000), grant.signal)
    expect(shelf.take('large')).toBeUndefined()
    grant.abort()
    expect(shelf.take('latest')).toBeUndefined()
    shelf.keep('expired', 'x', other.signal)
    vi.advanceTimersByTime(600000)
    expect(shelf.take('expired')).toBeUndefined()
  } finally { vi.useRealTimers() }
})

it('refuses qualified, executable and external content before exporting an SVG', async () => {
  const send = vi.fn()
  const channel = openResultChannel('snapshot', 'window', '1', send)
  const pending = channel.request('svg').catch(() => undefined)
  try {
    for (const fragment of ['<s:script xmlns:s="http://www.w3.org/2000/svg"/>', '<script/>', '<foreignObject/>',
      '<animate/>', '<image/>', '<text onclick=""/>', '<style>@import ""</style>', '<g fill="url(#a)"/>']) {
      const content = '<svg xmlns="http://www.w3.org/2000/svg">' + fragment + '</svg>'
      expect(channel.receive({ ...send.mock.calls[0][0], content }), fragment).toBe(false)
    }
  } finally { channel.close() }
  expect(await pending).toBeUndefined()
})
