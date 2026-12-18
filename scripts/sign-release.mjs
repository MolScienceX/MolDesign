import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const certificate = process.env.MOLDESIGN_CERTIFICATE_FILE
const password = process.env.MOLDESIGN_CERTIFICATE_PASSWORD
if (!certificate || !password) {
  if (process.env.MOLDESIGN_SIGN_REQUIRED === '1') throw new Error('已要求发布签名，但未提供 MOLDESIGN_CERTIFICATE_FILE / MOLDESIGN_CERTIFICATE_PASSWORD。')
  console.log('未配置代码签名证书；安装包保持未签名状态，不得宣称已通过 SmartScreen 验证。')
  process.exit(0)
}
const version = JSON.parse((await import('node:fs')).readFileSync('package.json', 'utf8')).version
const installer = path.resolve(`release/MolDesign-${version}-x64.exe`)
if (!existsSync(installer)) throw new Error(`安装包不存在：${installer}`)
const signtool = process.env.SIGNTOOL_PATH ?? 'signtool.exe'
execFileSync(signtool, ['sign', '/fd', 'SHA256', '/td', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/f', certificate, '/p', password, installer], { stdio: 'inherit' })
execFileSync(signtool, ['verify', '/pa', installer], { stdio: 'inherit' })
