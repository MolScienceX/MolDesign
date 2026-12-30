import { isPublicKeyBase64 } from '../../shared/updateManifestFormat.mjs'

// Build-time pins only. Replace both empty strings together after the owner
// confirms the fingerprints. Never take production pins from runtime inputs.
const official = {
  daily: '',
  backup: '',
}

export function pluginTrust(diagnostics: boolean, env: Record<string, string | undefined>, pins = official) {
  const daily = diagnostics ? env.MOLDESIGN_PLUGIN_TEST_KEY : pins.daily
  const backup = diagnostics ? env.MOLDESIGN_PLUGIN_TEST_BACKUP_KEY : pins.backup
  if (!daily && !backup) return {}
  if (!daily || !backup || !isPublicKeyBase64(daily) || !isPublicKeyBase64(backup) || daily === backup) {
    throw new Error('Expected two distinct MolSpect Ed25519 public keys (daily and backup)')
  }
  const prefix = diagnostics ? 'MD_TEST_TRUST_' : ''
  return { daily: prefix + daily, backup: prefix + backup }
}
