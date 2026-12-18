import { describe, expect, it } from 'vitest'

import {
  localizeEditorError,
  localizeEditorMessage,
} from '../../packages/core/src/ketcher/editorLocalization'

describe('localizeEditorMessage', () => {
  it('maps common editor errors', () => {
    expect(localizeEditorMessage('Error processing file')).toBe(
      '错误：处理文件时出错',
    )
    expect(localizeEditorMessage('This feature is not available in your browser')).toBe(
      '错误：当前浏览器不支持此功能',
    )
  })

  it('preserves dynamic details after a known error prefix', () => {
    expect(localizeEditorMessage('Unable to accept file(s). CC(=O)O')).toBe(
      '错误：无法接收文件。CC(=O)O',
    )
  })

  it('prefixes unknown errors without translating chemical text', () => {
    expect(localizeEditorMessage('CC(=O)O')).toBe('错误：CC(=O)O')
    expect(localizeEditorMessage('C1=CC=CC=C1')).toBe('错误：C1=CC=CC=C1')
  })

  it('does not prefix Chinese or already localized messages twice', () => {
    expect(localizeEditorMessage('错误：处理文件时出错')).toBe('错误：处理文件时出错')
    expect(localizeEditorMessage('无法解析结构')).toBe('无法解析结构')
  })

  it('translates upstream MOL and RXN reaction guard errors', () => {
    expect(localizeEditorMessage('The structure cannot be saved as *.MOL due to reaction arrows.')).toBe(
      '错误：含反应箭头的结构不能保存为 MOL 文件，请改用 RXN 或 .mold 格式',
    )
    expect(localizeEditorMessage('The structure cannot be saved as *.RXN: there is no reaction arrows.')).toBe(
      '错误：当前文档没有反应箭头，不能保存为 RXN 文件',
    )
  })

  it('removes IPC wrappers before displaying Chinese OLE errors', () => {
    const error = new Error(
      "Error invoking remote method 'ole:read': Error: 无法连接 Office 内嵌对象。",
    )
    expect(localizeEditorError(error)).toBe('无法连接 Office 内嵌对象。')
  })
})
