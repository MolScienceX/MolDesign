import { release } from './compute'

const required = ['proton', 'carbon', 'dataNotes', 'dataLicense', 'engineLicense', 'notices'] as const
type Material = typeof required[number]
type Inputs = Readonly<Record<Material, Uint8Array<ArrayBuffer>>>

async function hash(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

// Baseline for nmrshiftdb2-20260315-union. Updating the dataset requires a fresh review.
const baseline = {
  proton: '0baa518705eca10385b3e1dad1ac59012adb90408a7f30822503de6db0bebfd3',
  carbon: '8428d66cb34b6d0c027e17823ad4277afe9a2bc163fa6f957b4c617b1f91bc63',
  dataLicense: '00322cc450c2e53e305c082e1ab7454f108b7df51c0dbee0a07932666b245516',
  engineLicense: '10d96b2522ddb27a17ac3ef037339cb2478f8e3444898e28e88d47757e394357',
}

function requireReferences(bytes: Uint8Array, name: string, terms: string[]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  for (const term of terms) {
    if (!text.includes(term)) throw new Error(name + ' missing ' + term)
  }
}

// Read-only inspection of source materials. Never trust this as evidence that a distributed file is signed.
export async function inspectReleaseMaterials(inputs: Inputs, engineVersion: string) {
  if (release.engineVersion !== engineVersion) throw new Error('Inconsistent engineVersion')
  for (const name of required) {
    if (!inputs[name]?.byteLength) throw new Error('Missing ' + name)
  }
  requireReferences(inputs.dataNotes, 'dataNotes', [release.libraryVersion, 'h1.hose.json', 'c13.hose.json',
    'NMRShiftDB-DATA-LICENSE.txt', 'Contains information from nmrshiftdb2'])
  requireReferences(inputs.notices, 'notices', [release.name, 'h1.hose.json', 'c13.hose.json',
    'NMRShiftDB-DATA-LICENSE.txt', 'NMR-MIT.txt', 'NMR-DATA.md'])
  const inventory: Record<string, { size: number; sha256: string }> = {}
  for (const key of required) {
    const bytes = inputs[key]
    inventory[key] = { size: bytes.byteLength, sha256: await hash(bytes) }
  }
  for (const name of ['proton', 'carbon'] as const) {
    if (inventory[name].sha256 !== baseline[name]) throw new Error('Unexpected spectrum data: ' + name)
  }
  // Permit checkout line endings in license texts, but report the exact bytes above.
  for (const name of ['dataLicense', 'engineLicense'] as const) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(inputs[name])
    if (await hash(new TextEncoder().encode(text.replaceAll('\r\n', '\n'))) !== baseline[name]) {
      throw new Error('Unexpected license: ' + name)
    }
  }
  return { release, inventory }
}
