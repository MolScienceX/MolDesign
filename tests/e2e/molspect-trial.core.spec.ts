import path from 'node:path'
import { trialHit } from '../../packages/plugin-sdk/src'
import { test, expect } from '@playwright/test'
import { closeApps, launchApp } from './helpers'
import { referenceInputs } from '../fixtures/nmrReference'
import type { SelectionPrediction } from '../../packages/core/src/services/document/nmrTrial'

test.afterEach(closeApps)

test('the parallel provider renders a read-only selection through the host', async ({}, info) => {
  test.skip(info.project.name !== 'web', 'Trial modules are only imported by this test through the development server')
  test.setTimeout(180_000)
  const { page } = await launchApp()
  const workers: string[] = []
  page.on('worker', worker => { workers.push(worker.url()) })
  const base = '/@fs/' + path.resolve('packages/core/src').replaceAll('\\', '/') + '/'
  for (const { sample, nucleus } of referenceInputs.flatMap(sample => ['1H', '13C'].map(nucleus => ({ sample, nucleus })))) {
    const data = await page.evaluate(async ({ base, ket, nucleus }) => {
      const { editorService } = await import(base + 'ketcher/editorService.ts') as typeof import('../../packages/core/src/ketcher/editorService')
      const { documentStore: store } = await import(base + 'services/document/documentStore.ts') as typeof import('../../packages/core/src/services/document/documentStore')
      const { createSelectionNmrTrial, drawTrialResult } = await import(base + 'services/document/nmrTrial.ts') as typeof import('../../packages/core/src/services/document/nmrTrial')
      await editorService.setMolecule(ket)
      editorService.selectAll()
      await new Promise(resolve => setTimeout(resolve, 300))
      const snapshot = async () => ({ ket: await editorService.getKet(), revision: store.revision, dirty: store.dirty,
        saved: store.history.atSavePoint, undo: store.history.undoLength, redo: store.history.redoLength })
      const before = await snapshot()
      const trial = createSelectionNmrTrial()
      const results: SelectionPrediction[] = []
      const task = trial.start({ nucleus }, new AbortController().signal, value => results.push(value))
      const status = await task.completion
      await task.stopped
      if (status !== 'delivered') throw new Error(status)
      const [result] = results
      const graphic = drawTrialResult(result)
      const atoms = new Set(graphic.atoms.map(atom => atom.id))
      const counts = result.prediction.displayMolfile.split(/\r?\n/)[3]
      return {
        before, after: await snapshot(), integrals: result.prediction.signals.map(s => s.integral),
        match: result.links.groups.every(group => group.targetIds.length && group.resultIds.every(id => atoms.has(id))),
        same: graphic.snapshotId === result.snapshotId && graphic.structureId === result.links.structureId,
        complete: graphic.atoms.length === Number(counts.slice(0, 3)) && graphic.bonds.length === Number(counts.slice(3, 6)),
        graphic, svg: graphic.svg, version: graphic.version, style: graphic.style.fontsz, original: store.documentStyle.fontsz,
      }
    }, { base, ket: sample.ket, nucleus })
    expect(data.after).toEqual(data.before)
    expect(data.integrals).toEqual(sample.integrals[nucleus === '1H' ? 0 : 1])
    expect(data).toMatchObject({ match: true, complete: true, same: true, version: 1 })
    expect(data.style).toBe(data.original)
    const { graphic } = data
    const [left, top, width, height] = graphic.viewBox
    for (const factor of [0.5, 2]) {
      const hit = (x: number, y: number) => trialHit(graphic, graphic, (x - left) * factor,
        (y - top) * factor, width * factor, height * factor)
      for (const atom of graphic.atoms) expect(hit(atom.x, atom.y)).toBe(atom.id)
      for (const bond of graphic.bonds) {
        const a = graphic.atoms.find(atom => atom.id === bond.from)!
        const b = graphic.atoms.find(atom => atom.id === bond.to)!
        expect(hit((a.x + b.x) / 2, (a.y + b.y) / 2)).toBe(bond.id)
      }
    }
    expect(data.svg).toContain('<svg')
    expect(data.svg).not.toMatch(/<script|data-atom-id|data-testid/)
  }
  expect(workers.some(url => url.startsWith('blob:'))).toBe(true)
})
