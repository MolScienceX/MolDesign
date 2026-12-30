import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { LocalHoseProvider } from '../../packages/MolSpect-NMR-offline/src'
import { auditSignals } from '../fixtures/nmrSignalAudit'

const data = (name: string) => JSON.parse(readFileSync('packages/MolSpect-NMR-offline/nmr-data/' + name + '.hose.json', 'utf8'))
const provider = new LocalHoseProvider({ h1: data('h1'), c13: data('c13') })
const ethanol = { atoms: ['C', 'C', 'O'], bonds: [[0, 1, 1], [1, 2, 1]] }
const benzene = { atoms: Array<string>(6).fill('C'), bonds: Array.from({ length: 6 }, (_, i) => [i, (i + 1) % 6, 1 + i % 2]) }
const phenol = { atoms: [...benzene.atoms, 'O'], bonds: [...benzene.bonds, [0, 6, 1]] }

it('乙醇从 CCO 重排为 OCC 后按键回查甲基、亚甲基和羟基', async () => {
  const prediction = await provider.predict({ structure: 'OCC', nucleus: '1H' })
  const groups = auditSignals(ethanol, prediction)
  expect(groups.map(g => g.targetGroup)).toEqual([[0], [1], [2]])
  expect(groups.map(g => g.resultAnchors)).toEqual([[2], [1], [0]])
  expect(groups.map(g => g.integral)).toEqual([3, 2, 1])
  expect(groups[0].ppm).toBeGreaterThan(0.5)
  expect(groups[0].ppm).toBeLessThan(2)
  expect(groups[1].ppm).toBeGreaterThan(3)
  expect(groups[1].ppm).toBeLessThan(4.5)
  expect(auditSignals(ethanol, await provider.predict({ structure: 'OCC', nucleus: '13C' }))
    .map(g => g.targetGroup)).toEqual([[0], [1]])
})

it('苯按结果结构核对六个氢和全部六个碳，单独一个氢不可定位回目标碳', async () => {
  const prediction = await provider.predict({ structure: 'c1ccccc1', nucleus: '1H' })
  const all = [0, 1, 2, 3, 4, 5]
  expect(auditSignals(benzene, prediction)).toMatchObject([{ integral: 6, resultAnchors: all, targetGroup: all }])
  const signal = prediction.signals[0]
  const isolated = { ...signal, atomIndices: [signal.atomIndices[0]], integral: 1 }
  expect(auditSignals(benzene, { ...prediction, signals: [isolated] })[0].targetGroup).toBeNull()
})

it('苯酚按羟基、邻、间、对位核对两种谱，不依赖峰的排列', async () => {
  for (const nucleus of ['1H', '13C'] as const) {
    const prediction = await provider.predict({ structure: 'Oc1ccccc1', nucleus })
    const groups = auditSignals(phenol, prediction)
    expect(groups.map(g => g.targetGroup).sort()).toEqual([[1, 5], [2, 4], [3], [nucleus === '1H' ? 6 : 0]].sort())
    expect(groups.reduce((sum, g) => sum + g.integral, 0)).toBe(6)
    expect(groups.every(g => Number.isFinite(g.ppm))).toBe(true)
    const pair = prediction.signals.find(signal => signal.integral === 2)!
    const fragment = { ...pair, atomIndices: [pair.atomIndices[0]], integral: 1 }
    expect(auditSignals(phenol, { ...prediction, signals: [fragment] })[0].targetGroup).toBeNull()
  }
})

it('元素总数相同但键连接不同时只能在结果结构展示', async () => {
  const prediction = await provider.predict({ structure: 'COC', nucleus: '1H' })
  expect(auditSignals(ethanol, prediction).map(g => g.targetGroup)).toEqual([null])
})
