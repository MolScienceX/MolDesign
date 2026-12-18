import net from 'node:net'
import { isOleSessionId } from '../../../../shared/oleProtocol'

const MAX_RESPONSE_BYTES = 80 * 1024 * 1024

type OleResponse = {
  ket?: string
  ok?: boolean
  error?: string
}

type PendingRequest = {
  resolve: (response: OleResponse) => void
  reject: (error: Error) => void
  timeout: NodeJS.Timeout
}

type Connection = {
  socket: net.Socket
  buffer: Buffer
  pending: PendingRequest | null
}

const connections = new Map<string, Connection>()
const requestQueues = new Map<string, Promise<void>>()

function forgetConnection(sessionId: string, connection: Connection): void {
  if (connections.get(sessionId) === connection) {
    connections.delete(sessionId)
  }
}

function getConnection(sessionId: string): Connection {
  const existing = connections.get(sessionId)
  if (existing && !existing.socket.destroyed) {
    return existing
  }

  const connection: Connection = {
    socket: net.connect(`\\\\.\\pipe\\moldesign-ole-${sessionId}`),
    buffer: Buffer.alloc(0),
    pending: null,
  }
  connections.set(sessionId, connection)
  const rejectPending = (error: Error) => {
    const pending = connection.pending
    if (pending) {
      clearTimeout(pending.timeout)
      connection.pending = null
      pending.reject(error)
    }
    connection.socket.destroy()
    forgetConnection(sessionId, connection)
  }

  connection.socket.on('data', (chunk: Buffer) => {
    connection.buffer = Buffer.concat([connection.buffer, chunk])
    if (connection.buffer.length > MAX_RESPONSE_BYTES) {
      rejectPending(new Error('OLE 会话返回的数据超过大小限制'))
      return
    }
    const boundary = connection.buffer.indexOf(0x0a)
    if (boundary < 0) return
    const line = connection.buffer.subarray(0, boundary)
    connection.buffer = connection.buffer.subarray(boundary + 1)
    const pending = connection.pending
    if (!pending) {
      connection.buffer = Buffer.alloc(0)
      return
    }
    clearTimeout(pending.timeout)
    connection.pending = null
    try {
      const response = JSON.parse(line.toString('utf8')) as OleResponse
      if (typeof response !== 'object' || response === null || Array.isArray(response)) {
        throw new Error('invalid response')
      }
      if (response.error) pending.reject(new Error(response.error))
      else pending.resolve(response)
    } catch {
      pending.reject(new Error('OLE 会话返回了无效数据'))
    }
  })
  connection.socket.on('error', rejectPending)
  connection.socket.on('close', () => rejectPending(new Error('OLE 会话已关闭')))
  return connection
}

function sendRequest(
  sessionId: string,
  payload: object,
  timeoutMs: number,
): Promise<OleResponse> {
  const connection = getConnection(sessionId)
  return new Promise<OleResponse>((resolve, reject) => {
    const timeout = setTimeout(() => {
      connection.pending = null
      connection.socket.destroy()
      forgetConnection(sessionId, connection)
      reject(new Error('OLE 会话超时，请确认 Office 对象仍可编辑'))
    }, timeoutMs)
    connection.pending = { resolve, reject, timeout }
    try {
      connection.socket.write(`${JSON.stringify(payload)}\n`)
    } catch (error) {
      clearTimeout(timeout)
      connection.pending = null
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

function request(
  sessionId: string,
  payload: object,
  timeoutMs = 30_000,
): Promise<OleResponse> {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('OLE 内嵌编辑仅支持 Windows；当前平台无法连接 Office 对象。'))
  }
  if (!isOleSessionId(sessionId)) {
    return Promise.reject(new Error('OLE 会话标识无效'))
  }
  const previous = requestQueues.get(sessionId) ?? Promise.resolve()
  const result = previous.then(() => sendRequest(sessionId, payload, timeoutMs))
  const queued = result.then(
    () => undefined,
    () => undefined,
  )
  requestQueues.set(sessionId, queued)
  void queued.then(() => {
    if (requestQueues.get(sessionId) === queued) {
      requestQueues.delete(sessionId)
    }
  })
  return result
}

function isRetryableConnectionError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return ['ENOENT', 'EBUSY', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes(code ?? '')
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export async function readOleSession(sessionId: string): Promise<string> {
  const retryDeadline = Date.now() + 10_000
  let lastConnectionError: unknown
  while (true) {
    try {
      const response = await request(sessionId, { type: 'read', sessionId })
      if (typeof response.ket !== 'string' || response.ket.length === 0) {
        throw new Error('OLE 会话未返回分子结构')
      }
      return response.ket
    } catch (error) {
      if (!isRetryableConnectionError(error)) throw error
      lastConnectionError = error
      if (Date.now() >= retryDeadline) break
      await delay(100)
    }
  }
  throw new Error(
    '无法连接 Office 内嵌对象。请关闭此窗口，返回 Word 或 PowerPoint 后重新双击分子对象。',
    { cause: lastConnectionError },
  )
}

export async function commitOleSession(
  sessionId: string,
  ket: string,
  svg: string,
): Promise<void> {
  const response = await request(
    sessionId,
    { type: 'commit', sessionId, Ket: ket, Svg: svg },
    300_000,
  ).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'presentation update failed after save') {
      throw new Error('宿主已接收对象保存请求，但预览或布局更新失败。文档中的对象可能已包含新结构。', { cause: error })
    }
    throw error
  })
  if (response.error === 'container closed') {
    throw new Error('Office 中的对象已关闭，无法回写。请使用“另存为”保存为本地 .mold 文档。')
  }
  if (!response.ok) {
    throw new Error(response.error || 'Office 对象保存失败')
  }
}

export async function closeOleSession(sessionId: string): Promise<void> {
  try {
    await request(sessionId, { type: 'close', sessionId }, 10_000)
  } catch {
    return
  } finally {
    const connection = connections.get(sessionId)
    if (connection) {
      connection.socket.end()
      connections.delete(sessionId)
    }
  }
}
