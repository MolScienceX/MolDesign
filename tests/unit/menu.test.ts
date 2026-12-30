import { BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSessionLocale } from '../../shared/i18n'
import { installApplicationMenu, setNmrMenuMode } from '../../shells/electron/main/menu'

const mocks = vi.hoisted(() => ({
  template: [] as MenuItemConstructorOptions[],
  setApplicationMenu: vi.fn(),
}))

vi.mock('electron', () => {
  class BrowserWindow {
    webContents = { send: vi.fn() }

    isDestroyed(): boolean {
      return false
    }
  }

  return {
    BrowserWindow,
    Menu: {
      buildFromTemplate: (template: MenuItemConstructorOptions[]) => {
        mocks.template = template
        return template
      },
      setApplicationMenu: mocks.setApplicationMenu,
    },
  }
})

function submenu(label: string): MenuItemConstructorOptions[] {
  const item = mocks.template.find((candidate) => candidate.label === label)
  if (!item || !Array.isArray(item.submenu)) {
    throw new Error(`未找到 ${label} 菜单`)
  }
  return item.submenu
}

function click(item: MenuItemConstructorOptions, window: BrowserWindow): void {
  item.click?.({} as Electron.MenuItem, window, {} as Electron.KeyboardEvent)
}

beforeEach(() => {
  mocks.template = []
  vi.clearAllMocks()
})

afterEach(() => setSessionLocale('zh-CN'))

describe('application menu', () => {
  it.each([
    ['zh-CN', '分析', '基本属性'],
    ['en', 'Analysis', 'Basic properties'],
  ] as const)('基本属性原生入口在分析菜单并使用统一命令 ID：%s', (locale, group, title) => {
    setSessionLocale(locale)
    installApplicationMenu()
    const item = submenu(group).find((candidate) => candidate.id === 'structure.compute')
    expect(item?.label).toBe(title)
    const window = new BrowserWindow()
    click(item!, window)
    expect(window.webContents.send).toHaveBeenCalledExactlyOnceWith('menu:action', 'structure.compute')
  })

  it('分析菜单给出两种核磁与检查结构，结构菜单只留改图动作', () => {
    installApplicationMenu()
    const analysis = submenu('分析')
    expect(analysis.map((item) => item.id)).toEqual(['structure.compute', undefined, 'check'])
    const nmr = analysis.find((item) => item.label === 'NMR谱学预测')
    expect((nmr?.submenu as MenuItemConstructorOptions[]).map((item) => item.id)).toEqual(['nmr-h1', 'nmr-c13'])
    expect(submenu('结构').map((item) => item.id)).toEqual(['layout', 'perspective', 'aromatize', 'dearomatize'])
    // 工具菜单不再重复结构式美化与检查结构。
    expect(submenu('工具').map((item) => item.id)).not.toContain('layout')
    expect(submenu('工具').map((item) => item.id)).not.toContain('check')
  })

  it('文本菜单直接列出文字格式命令', () => {
    installApplicationMenu()
    const ids = submenu('文本').map((item) => item.id).filter(Boolean)
    expect(ids).toEqual([
      'text-format', 'text-bold', 'text-italic', 'text-underline', 'text-superscript', 'text-subscript',
      'text-align-left', 'text-align-center', 'text-align-right', 'text-align-justify', 'text-symbols',
    ])
  })

  it('插件菜单从安装开始，管理标题不可点击，下面列出插件', () => {
    installApplicationMenu()
    const items = submenu('插件')
    expect(items[0]).toMatchObject({ id: 'template-plugins', label: '插件安装' })
    expect(items[1]).toMatchObject({ label: '插件管理', enabled: false })
    expect(items[1].click).toBeUndefined()
    expect(items[2]).toMatchObject({ id: 'official-nmr', label: 'MolSpect-NMR-offline' })
    expect(items).toHaveLength(3)
  })

  it('最近文件为空时显示禁用占位', () => {
    installApplicationMenu([])

    const recent = submenu('文件').find((item) => item.label === '最近文件')
    expect(recent?.submenu).toEqual([{ label: '无最近文件', enabled: false }])
    expect(mocks.setApplicationMenu).toHaveBeenCalledOnce()
  })

  it('最近文件项发送路径，清空项发送动作', () => {
    installApplicationMenu(['C:\\documents\\a.mol', 'C:\\documents\\b.ket'])
    const window = new BrowserWindow()
    const recent = submenu('文件').find((item) => item.label === '最近文件')
    if (!recent || !Array.isArray(recent.submenu)) {
      throw new Error('未找到最近文件菜单')
    }

    click(recent.submenu[0], window)
    click(recent.submenu[recent.submenu.length - 1], window)

    expect(window.webContents.send).toHaveBeenNthCalledWith(
      1,
      'file:open-with',
      'C:\\documents\\a.mol',
    )
    expect(window.webContents.send).toHaveBeenNthCalledWith(
      2,
      'menu:action',
      'recent-clear',
    )
  })

  it('编辑、缩放和关于使用渲染进程动作', () => {
    installApplicationMenu()
    const window = new BrowserWindow()
    const cases = [
      ['编辑', '撤销', 'undo'],
      ['编辑', '重做', 'redo'],
      ['编辑', '剪切', 'cut'],
      ['编辑', '全选', 'select-all'],
      ['视图', '放大', 'zoom-in'],
      ['视图', '缩小', 'zoom-out'],
      ['视图', '实际大小', 'zoom-reset'],
      ['帮助', '关于分子设计', 'about'],
    ] as const

    for (const [menuLabel, itemLabel, action] of cases) {
      const item = submenu(menuLabel).find((candidate) => candidate.label === itemLabel)
      expect(item?.role).toBeUndefined()
      if (!item) {
        throw new Error(`未找到 ${itemLabel}`)
      }
      click(item, window)
      expect(window.webContents.send).toHaveBeenLastCalledWith('menu:action', action)
    }
  })

  it('文件、标签和窗口键位只走渲染命令，Alt+F4 保留系统关窗', () => {
    installApplicationMenu()
    const expected = [
      ['文件', '新建', 'new', 'CmdOrCtrl+N'],
      ['文件', '打开', 'open', 'CmdOrCtrl+O'],
      ['文件', '保存', 'save', 'CmdOrCtrl+S'],
      ['文件', '另存为', 'save-as', 'CmdOrCtrl+Shift+S'],
      ['文件', '关闭标签页', 'close-tab', 'CmdOrCtrl+W'],
      ['窗口', '下一个标签', 'next-tab', 'CmdOrCtrl+Tab'],
      ['窗口', '上一个标签', 'previous-tab', 'CmdOrCtrl+Shift+Tab'],
      ['窗口', '最小化', 'minimize', 'CmdOrCtrl+M'],
      ['视图', '切换全屏', 'fullscreen', 'F11'],
      ['工具', '绘图设置', 'settings', 'CmdOrCtrl+,'],
      ['分析', '检查结构', 'check', 'Alt+S'],
      ['编辑', '粘贴', 'office-paste', 'CmdOrCtrl+V'],
    ] as const
    for (const [menuLabel, itemLabel, id, accelerator] of expected) {
      const item = submenu(menuLabel).find((candidate) => candidate.label === itemLabel)
      expect(item, `${menuLabel}/${itemLabel}`).toMatchObject({ id, accelerator, registerAccelerator: false })
      expect(item?.role).toBeUndefined()
    }
    const close = submenu('窗口').find((item) => item.role === 'close')
    expect(close).toMatchObject({ accelerator: 'Alt+F4' })
  })
})

it('reflects disabled and missing packages in both native actions, including menu rebuilds', () => {
  for (const [mode, reason] of [['disabled', '已停用'], ['removed', '未安装'], ['revoked', '授权已撤销']] as const) {
    setNmrMenuMode(mode)
    installApplicationMenu()
    const items = submenu('分析')[1].submenu as MenuItemConstructorOptions[]
    expect(items.map(item => item.id)).toEqual(['nmr-h1', 'nmr-c13'])
    for (const item of items) {
      expect(item.enabled).toBe(false)
      expect(item.label).toContain(reason)
    }
  }
  setNmrMenuMode('enabled')
})
