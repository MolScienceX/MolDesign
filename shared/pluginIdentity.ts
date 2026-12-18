const idLabel = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** Shared namespace for a plugin manifest and its persistent document members. */
export function isValidPluginId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 3 || value.length > 64) return false
  return value.split('.').every((label) => label.length <= 63 && idLabel.test(label))
}
