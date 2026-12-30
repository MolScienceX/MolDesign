import { useEffect, useState } from 'react'
import packageJson from '../../../../package.json'
import { aboutService } from '../services/aboutService'
import { EDITOR_ENGINE_BASELINE_VERSION } from '../ketcher/editorCompatibility'
import { PRODUCT_FULL_NAME } from '../../../../shared/branding'
import { message } from '../../../../shared/i18n'
import logoUrl from '../../../../resources/logo.svg'
import { getPlatform } from '../platform'

declare const __BUILD_ID__: string | undefined

const buildId = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'
const dependencies = packageJson.dependencies

/** 分组标题、字段和值都用同一份维护源：依赖版本直接读 package.json（AC-032）。 */
const thirdPartyComponents = [
  `Ketcher ${EDITOR_ENGINE_BASELINE_VERSION}（Apache-2.0）`,
  'Indigo（Apache-2.0，Ketcher 结构服务）',
  `React ${dependencies.react}、React DOM ${dependencies['react-dom']}（MIT）`,
  `Lexical ${dependencies.lexical}（MIT）`,
  `fflate ${dependencies.fflate}（MIT）`,
  `openchemlib-extended ${dependencies['openchemlib-extended']}（BSD-3-Clause）`,
  `electron-store ${dependencies['electron-store']}（MIT）`,
  'Noto Sans / Noto Serif（SIL OFL 1.1）',
].join('、')

export function AboutDialog() {
  const [isOpen, setIsOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => aboutService.subscribe(setIsOpen), [])

  const host = getPlatform().keyPlatform
  const platform = host === 'linux' ? message('about.platformLinux')
    : host === 'windows' ? message('about.platformDesktop') : message('about.platformWeb')
  const engine = message('about.engineDetail').replace('{version}', EDITOR_ENGINE_BASELINE_VERSION)
  const versionText = [
    `${message('about.product')}：${PRODUCT_FULL_NAME}`,
    `${message('about.productVersion')}：${packageJson.productVersion}`,
    `${message('about.buildNumber')}：${buildId}`,
    `${message('about.platform')}：${platform}`,
    `${message('about.engine')}：${engine}`,
    `${message('about.productLicense')}：${message('about.licenseValue')}（${message('about.licenseFile')}）`,
    `${message('about.thirdParty')}：${thirdPartyComponents}（${message('about.thirdPartyFile')}）`,
    `${message('about.dataLicense')}：${message('about.nmrData')}`,
    message('about.brandNote'),
  ].join('\n')

  const copyVersion = async () => {
    try {
      await getPlatform().clipboard.writeTextClipboard(versionText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="dialog-backdrop" role="presentation">
      <section
        className="unsaved-dialog about-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-dialog-title"
      >
        <div className="about-brand">
          <img src={logoUrl} alt="分子设计 LOGO" />
          <div>
            <h2 id="about-dialog-title">{message('about.title')} {PRODUCT_FULL_NAME}</h2>
            <p>桌面分子结构绘图软件</p>
          </div>
        </div>
        <div className="about-groups">
          <section className="about-group" data-testid="about-product">
            <h3>{message('about.product')}</h3>
            <dl className="about-details">
              <div>
                <dt>{message('about.productVersion')}</dt>
                <dd>{packageJson.productVersion}</dd>
              </div>
              <div>
                <dt>{message('about.buildNumber')}</dt>
                <dd>{buildId}</dd>
              </div>
              <div>
                <dt>{message('about.platform')}</dt>
                <dd>{platform}</dd>
              </div>
            </dl>
          </section>
          <section className="about-group" data-testid="about-engine">
            <h3>{message('about.engine')}</h3>
            <dl className="about-details">
              <div>
                <dt>Ketcher</dt>
                <dd>{EDITOR_ENGINE_BASELINE_VERSION}</dd>
              </div>
              <div>
                <dt>Indigo</dt>
                <dd>ketcher-standalone {dependencies['ketcher-standalone']}</dd>
              </div>
            </dl>
          </section>
          <section className="about-group" data-testid="about-third-party">
            <h3>{message('about.thirdParty')}</h3>
            <p className="about-value">{thirdPartyComponents}</p>
            <p className="about-note">{message('about.thirdPartyFile')}</p>
          </section>
          <section className="about-group" data-testid="about-data-license">
            <h3>{message('about.dataLicense')}</h3>
            <p className="about-value">{message('about.nmrData')}</p>
          </section>
          <section className="about-group" data-testid="about-product-license">
            <h3>{message('about.productLicense')}</h3>
            <p className="about-value">{message('about.licenseValue')}</p>
            <p className="about-note">{message('about.licenseFile')}</p>
          </section>
        </div>
        <div className="about-note">
          <p>{message('about.brandNote')}</p>
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={() => { void copyVersion() }}>{copied ? message('about.copied') : message('about.copyVersion')}</button>
          <button type="button" onClick={() => aboutService.close()}>
            {message('shell.close')}
          </button>
        </div>
      </section>
    </div>
  )
}
