import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'
import { predictBoth, referenceInputs } from '../fixtures/nmrReference'

test.afterEach(closeApps)

test('从当前编辑器导出 MOL，核对三种分子的氢谱、碳谱和原子对应', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  expect(referenceInputs).toHaveLength(3)
  for (const sample of referenceInputs) {
    await test.step(sample.formula, async () => {
      const { ket, mol } = await page.evaluate(async input => {
        const editor = window.ketcher!
        await editor.setMolecule(input)
        const ket = await editor.getKet()
        const mol = await editor.getMolfile('v2000')
        if (await editor.getKet() !== ket) throw new Error('导出时编辑器内容改变')
        return { ket, mol }
      }, sample.ket)
      const spectra = await predictBoth(ket, mol)
      expect(spectra.map(s => s.groups.map(g => g.integral))).toEqual(sample.integrals)
      for (const { groups } of spectra) {
        expect(groups.every(g => g.targetGroup !== null && Number.isFinite(g.ppm))).toBe(true)
      }
      const protons = spectra[0].groups
      if (sample.formula === 'C2H6O') {
        expect(protons.map(g => g.targetGroup)).toEqual([[0], [1], [2]])
        expect(protons.map(g => g.resultAnchors)).toEqual([[2], [1], [0]])
      }
      if (sample.formula === 'C6H6') {
        expect(protons[0].resultAnchors).toEqual([0, 1, 2, 3, 4, 5])
        expect(protons[0].targetGroup).toEqual([0, 1, 2, 3, 4, 5])
      }
    })
  }
})
