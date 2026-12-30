import { compute, type Input } from '../../packages/MolSpect-NMR-offline/compute'
import { readFileSync } from 'node:fs'
import { referenceInputs } from './nmrReference'

export const samples = referenceInputs
export function readLibrary(file: string) {
  return Promise.resolve(new Uint8Array(readFileSync('packages/MolSpect-NMR-offline/nmr-data/' + file)))
}

// Node fixture for the three neutral S01/CCO/benzene samples. Real conversion uses the host adapter.
export async function referenceMol(ket: string) {
  const data = JSON.parse(ket)
  const { atoms, bonds } = data[data.root.nodes[0].$ref]
  const field = (n: number) => String(n).padStart(3)
  return ['MolDesign', '  offline', '', field(atoms.length) + field(bonds.length) + '  0  0  0  0            999 V2000',
    ...atoms.map(({ label, location }: { label: string; location: number[] }) =>
      location.map(x => x.toFixed(4).padStart(10)).join('') + ' ' + label.padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0'),
    ...bonds.map(({ atoms: [a, b], type }: { atoms: number[]; type: number }) =>
      field(a + 1) + field(b + 1) + field(type) + '  0  0  0  0'),
    'M  END', ''].join('\n')
}

// Node-only stand-in. Browser coverage launches the real dedicated worker.
export class FixtureWorker {
  terminate() {}
  onmessage!: (event: { data: unknown }) => void
  postMessage(input: Input & { id: number }) {
    void compute(input).then(data => this.onmessage({ data: { ...data, id: input.id } }))
  }
}

export function fixtureService(read: typeof readLibrary): import('../../shared/officialState').PackageService {
  return async command => {
    const status = { mode: 'enabled' as const, counts: { calculation: 0, window: 0, export: 0 } }
    if (command.action !== 'acquire') return status
    const database = await read(command.nucleus === '13C' ? 'c13.hose.json' : 'h1.hose.json')
    return { ...status, worker: new Uint8Array([1]), database, engineSha256: 'test-worker' }
  }
}

export function openFixtureFrame(fail: () => void) {
  const worker = new Worker('fixture')
  worker.onerror = fail
  return {
    port: {
      addEventListener(_type: string, listener: Worker['onmessage']) { worker.onmessage = listener },
      start() {},
      postMessage: worker.postMessage.bind(worker),
    },
    close: () => worker.terminate(),
  }
}
