import { describe, expect, it } from 'vitest'
import { toolGroups } from '../../packages/core/src/services/commands/toolCatalog'

const annotation = toolGroups.find((group) => group.id === 'annotation')

describe('T06 left annotation tools', () => {
  it('keeps the bracket and R-group rows with their existing expansions', () => {
    expect(annotation?.buttons.map((button) => button.id)).toEqual([
      'reaction.arrow', 'reaction.plus', 'bracket.square', 'reaction.rgroup',
      'reaction.chargePlus', 'reaction.chargeMinus', 'reaction.enhancedStereo', 'reaction.radical',
    ])
    expect(annotation?.buttons.find((button) => button.id === 'bracket.square')?.children?.map((button) => button.testId))
      .toEqual(['bracket-square-choice', 'bracket-round', 'bracket-curly'])
    expect(annotation?.buttons.find((button) => button.id === 'reaction.rgroup')?.children?.map((button) => button.testId))
      .toEqual(['rgroup-choice', 'group-me', 'group-et', 'group-ph'])
  })

  it('exposes charge variants and radical/lone-pair choices without a standalone rotate button', () => {
    const plus = annotation?.buttons.find((button) => button.id === 'reaction.chargePlus')
    const minus = annotation?.buttons.find((button) => button.id === 'reaction.chargeMinus')
    const radical = annotation?.buttons.find((button) => button.id === 'reaction.radical')
    expect(plus?.children?.map((button) => button.testId)).toEqual(['charge-plus-plain', 'charge-plus-circle', 'charge-plus-radical'])
    expect(minus?.children?.map((button) => button.testId)).toEqual(['charge-minus-plain', 'charge-minus-circle', 'charge-minus-radical'])
    expect(radical?.children?.map((button) => button.testId)).toEqual(['radical-dot', 'lone-pair'])
    expect(toolGroups.flatMap((group) => group.buttons).some((button) => button.id === 'reaction.rotate')).toBe(false)
  })
})
