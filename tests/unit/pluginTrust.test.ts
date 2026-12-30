import { generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { pluginTrust } from '../../shells/electron/pluginTrust'

function key() {
  return generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
}
const daily = key(), backup = key()
const env = { MOLDESIGN_PLUGIN_TEST_KEY: key(), MOLDESIGN_PLUGIN_TEST_BACKUP_KEY: key() }
it('keeps diagnostic keys out of production even if present in the environment', () => {
  expect(pluginTrust(false, env, { daily: '', backup: '' })).toEqual({})
  expect(pluginTrust(false, env, { daily, backup })).toEqual({ daily, backup })
  expect(pluginTrust(true, {}, { daily, backup })).toEqual({})
  expect(pluginTrust(true, env, { daily, backup })).toEqual({
    daily: 'MD_TEST_TRUST_' + env.MOLDESIGN_PLUGIN_TEST_KEY,
    backup: 'MD_TEST_TRUST_' + env.MOLDESIGN_PLUGIN_TEST_BACKUP_KEY,
  })
})
it('rejects partial, duplicated or malformed plugin identities before a build', () => {
  for (const pair of [{ daily, backup: '' }, { daily: '', backup }, { daily, backup: daily }, { daily, backup: 'bad' }]) {
    expect(() => pluginTrust(false, env, pair)).toThrow()
    expect(() => pluginTrust(true, { MOLDESIGN_PLUGIN_TEST_KEY: pair.daily, MOLDESIGN_PLUGIN_TEST_BACKUP_KEY: pair.backup }, { daily, backup })).toThrow()
  }
})
