import { runnerImport } from 'vite'
import { writeFileSync, readFileSync } from 'node:fs'
import { createPrivateKey } from 'node:crypto'

const notice = process.argv[2] === 'policy'
const [, , version, sequence, minHost, maxHost] = process.argv
const [output, privateKey] = process.argv.slice(notice ? 4 : 6)
if (notice ? !privateKey || !output?.endsWith('.mdkeys') : !output?.endsWith(privateKey ? '.mdpkg' : '.payload')) {
  throw new Error('Expected VERSION SEQUENCE MIN_HOST MAX_HOST_EXCLUSIVE OUTPUT.payload or OUTPUT.mdpkg KEY.pem (passphrase via stdin), or policy NOTICE.json OUTPUT.mdkeys KEY.pem')
}
const { module: tools } = await runnerImport('./scripts/pluginRelease.ts')
const body = notice ? JSON.parse(readFileSync(sequence, 'utf8')) : await tools.buildPayload(version, Number(sequence), minHost, maxHost)
let data = body
if (privateKey) {
  const key = readFileSync(privateKey, 'utf8')
  if (!key.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----') || process.stdin.isTTY) {
    throw new Error('Use encrypted PKCS#8 and non-interactive passphrase input')
  }
  const passphrase = readFileSync(0)
  try {
    const n = passphrase.findIndex(b => b === 10 || b === 13)
    const sign = notice ? tools.signPolicy : tools.signPayload
    data = sign(body, createPrivateKey({ key, passphrase: n < 0 ? passphrase : passphrase.subarray(0, n) }))
  } finally { passphrase.fill(0) }
}
writeFileSync(output, data, { flag: 'wx' })
console.log(output, data.length)
