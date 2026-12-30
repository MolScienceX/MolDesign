import { linkSignals } from './links'
import type { TrialMolecule } from '../plugin-sdk/src'
import { LocalHoseProvider, ENGINE_ID, ENGINE_VERSION, DB_VERSION, type Nucleus } from './src'
import { DEFAULT_TIER_THRESHOLDS } from './src/tiers'

export const release = Object.freeze({
  id: 'org.moldesign.molspect-nmr-offline', name: 'MolSpect-NMR-offline',
  version: '0.1.0-trial.1', engine: ENGINE_ID, engineVersion: ENGINE_VERSION, libraryVersion: DB_VERSION,
})

export interface Input {
  target: TrialMolecule
  nucleus: Nucleus
  database: Uint8Array<ArrayBuffer>
}
export async function compute({ target, nucleus, database }: Input) {
  const table = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(database))
  const provider = new LocalHoseProvider(nucleus === '1H' ? { h1: table } : { c13: table })
  const prediction = await provider.predict({ structure: target.mol, nucleus })
  return { prediction, links: linkSignals(target, prediction), maxSphere: 5, thresholds: DEFAULT_TIER_THRESHOLDS[nucleus], unit: 'ppm' as const }
}
