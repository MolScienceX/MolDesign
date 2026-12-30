import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { EQUIPMENT_CATALOG } from '../../packages/core/src/services/document/equipmentCatalog'
import { builtInTemplates } from '../../shared/templates'
import { defaultKeys, drawingAction, drawingBindings, drawingKey, validateDrawingKeys } from '../../packages/core/src/services/commands/drawingKeys'
import { matchKeyboardCommand } from '../../packages/core/src/services/commands/keyboard'

describe('本地试用反馈', () => {
  it('按作用域分配键位，拒绝同域冲突和无效组合', () => {
    expect(new Set(drawingBindings.map(row => row.id)).size).toBe(drawingBindings.length)
    expect(validateDrawingKeys(defaultKeys)).toBe(true)
    const assign = (key: string) => validateDrawingKeys({ ...defaultKeys, 'canvas.bond.single.0': key })
    expect(assign('e')).toBe(false)
    expect(assign('Ctrl+S')).toBe(false)
    expect(assign('')).toBe(true)
    expect(assign('o')).toBe(true)
    expect(drawingAction('atom', 'e')).toBe('Et')
    expect(drawingAction('atom', 'E')).toBe('CO2Me')
    expect(drawingAction('canvas', 'e')).toBe('reaction.arrow')
    expect(drawingAction('bond', 'a')).toBe('benzene')
    expect(drawingKey({ code: 'KeyX', shiftKey: true } as KeyboardEvent)).toBe('X')
  })

  it('三个窗口按钮使用同一尺寸的矢量图标', () => {
    const source = readFileSync('packages/core/src/components/shell/TitleBar.tsx', 'utf8')
    expect(source.match(/<CaptionIcon /g)).toHaveLength(3)
  })
  it('保留旧库并加入新的实验和分子模板', () => {
    expect(EQUIPMENT_CATALOG.map(item => item.kind)).toContain('buchner-funnel')
    expect(EQUIPMENT_CATALOG.length).toBeGreaterThanOrEqual(50)
    expect(builtInTemplates.some(t => t.name === 'Caffeine')).toBe(true)
    expect(new Set(builtInTemplates.map(t => t.id)).size).toBeGreaterThanOrEqual(379)
  })
  it.each([['X','bond.single'], ['E','reaction.arrow'], ['J','template.benzene'], ['A','template.benzene']])('画布 %s 选工具', (key, id) => {
    const event = { code: 'Key' + key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false } as KeyboardEvent
    expect(matchKeyboardCommand(event, { platform: 'windows' })).toBe(id)
    expect(matchKeyboardCommand(event, { platform: 'web', textInput: true })).toBeNull()
  })
})
