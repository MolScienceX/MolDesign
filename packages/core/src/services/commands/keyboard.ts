import { drawingAction, drawingKey } from './drawingKeys'
import { KEYMAP, type KeyBinding, type KeyPlatform } from '../../../../../shared/keymap'
import { isComposingKeyboardEvent } from '../input/keyboardFocus'

export interface KeyboardMatchContext {
  platform: KeyPlatform
  textInput?: boolean
  modal?: boolean
  recovery?: boolean
  skipDrawing?: boolean
}

function matchesShortcut(event: KeyboardEvent, shortcut: string, binding: KeyBinding): boolean {
  const parts = shortcut.split('+')
  const key = parts.at(-1)!
  const ctrl = parts.includes('Ctrl')
  const meta = parts.includes('Meta')
  if (event.ctrlKey !== ctrl || event.metaKey !== meta || event.shiftKey !== parts.includes('Shift') || event.altKey !== parts.includes('Alt')) return false
  const code = /^[A-Z]$/.test(key) ? `Key${key}` : /^[0-9]$/.test(key) ? `Digit${key}` : {
    ',': 'Comma',
    '=': 'Equal',
    '-': 'Minus',
  }[key] ?? key
  return event.code === code || Boolean(binding.extraCodes?.includes(event.code))
}

export function matchKeyboardCommand(event: KeyboardEvent, context: KeyboardMatchContext): string | null {
  if (isComposingKeyboardEvent(event) || context.modal || context.recovery) return null
  for (const binding of KEYMAP) {
    if (binding.scope === 'system' || (context.textInput && !binding.textInput)) continue
    const shortcut = binding[context.platform]
    if (shortcut && matchesShortcut(event, shortcut, binding)) return binding.commandId
  }
  return context.textInput || context.skipDrawing ? null : drawingAction('canvas', drawingKey(event)) ?? null
}
