import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeInt, decodeKdx } from '../../shells/electron/main/documentCodecs'
import { readDocument } from '../../shells/electron/main/documentManager'

const fixtures = path.resolve('tests/fixtures')

describe('third-party document decoders', () => {
  it('reads a synthetic KingDraw KDX as six atoms and six bonds', async () => {
    const filePath = path.join(fixtures, 'kingdraw-sample.kdx')
    const ket = JSON.parse(decodeKdx(await readFile(filePath)))
    expect(ket.mol0.atoms).toHaveLength(6)
    expect(ket.mol0.bonds).toHaveLength(6)
    expect(ket.mol0.bonds.map((bond: { type: number }) => bond.type)).toEqual([1, 2, 1, 2, 1, 2])
    expect(await readDocument(filePath)).toBe(JSON.stringify(ket))
  })

  it('extracts a valid MOL V2000 section from a synthetic InDraw INT', async () => {
    const filePath = path.join(fixtures, 'indraw-sample.int')
    const mol = decodeInt(await readFile(filePath))
    expect(mol).toContain('MolDesign 01010000002D')
    expect(mol).toContain('6  6  0')
    expect(mol).toContain('V2000')
    expect(mol.trimEnd().endsWith('M  END')).toBe(true)
    expect(mol).not.toContain('InDrawENDTAG')
    expect(await readDocument(filePath)).toBe(mol)
  })

  it('rejects malformed containers instead of passing them to the editor', () => {
    expect(() => decodeKdx(Buffer.from('not a zip'))).toThrow()
    expect(() => decodeInt(Buffer.from('INDRAW_INT_COMPRESSED\nnot-base64!'))).toThrow('Base64')
  })
})
