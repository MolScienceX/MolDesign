import { describe, expect, it } from 'vitest'
import { isOleSessionId } from '../../shared/oleProtocol'
import { extractOleSessionArg } from '../../shells/electron/main/ole/oleLaunchService'

describe('OLE session identifiers', () => {
  it('接受规范 GUID 并提取启动参数', () => {
    const sessionId = '{58b895e3-f149-4590-bf7d-71d01be9de31}'
    expect(isOleSessionId(sessionId)).toBe(true)
    expect(isOleSessionId(sessionId.toUpperCase())).toBe(true)
    expect(extractOleSessionArg(['electron', `--ole-session=${sessionId}`])).toBe(sessionId)
  })

  it('拒绝畸形或不可作为会话的标识', () => {
    expect(isOleSessionId('{58b895e3-f149-4590-bf7d-71d01be9de3-1}')).toBe(false)
    expect(isOleSessionId('{58b895e3-f149-0590-bf7d-71d01be9de31}')).toBe(false)
    expect(isOleSessionId('not-a-guid')).toBe(false)
    expect(extractOleSessionArg(['--ole-session=not-a-guid'])).toBeNull()
  })
})
