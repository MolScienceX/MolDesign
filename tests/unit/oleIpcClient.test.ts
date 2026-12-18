import { randomUUID } from 'node:crypto'
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

const servers: net.Server[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.close(() => resolve())
  })))
})

describe.skipIf(process.platform !== 'win32')('OLE named pipe framing', () => {
  it('在 UTF-8 多字节字符被拆到不同数据块时仍完整读回', async () => {
    const sessionId = `{${randomUUID()}}`
    const expected = JSON.stringify({ root: { nodes: [{ name: '中文原子与化学键🧪' }] } })
    const server = net.createServer((socket) => {
      let request = Buffer.alloc(0)
      socket.on('data', (chunk) => {
        request = Buffer.concat([request, chunk])
        if (!request.includes(0x0a)) return
        const response = Buffer.from(`${JSON.stringify({ ket: expected })}\n`, 'utf8')
        const chineseOffset = response.indexOf(Buffer.from('中', 'utf8'))
        socket.write(response.subarray(0, chineseOffset + 1))
        socket.write(response.subarray(chineseOffset + 1))
        request = Buffer.alloc(0)
      })
    })
    servers.push(server)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(`\\\\.\\pipe\\moldesign-ole-${sessionId}`, () => resolve())
    })

    const { closeOleSession, readOleSession } = await import('../../shells/electron/main/ole/oleIpcClient')
    await expect(readOleSession(sessionId)).resolves.toBe(expected)
    await closeOleSession(sessionId)
  })

  it('区分保存后预览更新失败与回写成功', async () => {
    const sessionId = `{${randomUUID()}}`
    const server = net.createServer((socket) => {
      socket.once('data', () => {
        socket.end('{"ok":false,"error":"presentation update failed after save"}\n')
      })
    })
    servers.push(server)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(`\\\\.\\pipe\\moldesign-ole-${sessionId}`, () => resolve())
    })

    const { commitOleSession } = await import('../../shells/electron/main/ole/oleIpcClient')
    await expect(commitOleSession(sessionId, '{}', '<svg/>')).rejects.toThrow(
      '宿主已接收对象保存请求，但预览或布局更新失败。文档中的对象可能已包含新结构。',
    )
  })

  it('命名管道稍后就绪时会重连而不是暴露 ENOENT', async () => {
    const sessionId = `{${randomUUID()}}`
    const expected = JSON.stringify({ root: { nodes: [] } })
    const server = net.createServer((socket) => {
      socket.on('data', () => {
        socket.write(`${JSON.stringify({ ket: expected })}\n`)
      })
    })
    servers.push(server)
    setTimeout(() => {
      server.listen(`\\\\.\\pipe\\moldesign-ole-${sessionId}`)
    }, 200)

    const { closeOleSession, readOleSession } = await import('../../shells/electron/main/ole/oleIpcClient')
    await expect(readOleSession(sessionId)).resolves.toBe(expected)
    await closeOleSession(sessionId)
  })
})
