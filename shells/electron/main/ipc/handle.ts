import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isTrustedRendererUrl } from '../ipcSecurity'

export function assertString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string') {
    throw new TypeError(`${name}必须是字符串`)
  }
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedRendererUrl(event.sender.getURL())) {
    throw new Error('拒绝来自非应用页面的 IPC 请求')
  }
}

export function handle(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    assertTrustedSender(event)
    return handler(event, ...args)
  })
}
