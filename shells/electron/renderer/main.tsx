import { connectNmr } from '../../../packages/core/src/services/nmr/nmrOperation'
import { createNmrTrial } from '../../../packages/core/src/plugins/officialNmr'
import { initializeLanguage } from '../../../packages/core/src/i18n/initializeLanguage'
import ReactDOM from 'react-dom/client'
import { initPlatform } from '../../../packages/core/src/platform'
import { createElectronPlatform } from './electronPlatform'
import App from '../../../packages/core/src/App'
import { NmrResultWindowApp } from '../../../packages/core/src/components/nmr/NmrResultWindowApp'
import { ChemicalPropertiesResultWindowApp } from '../../../packages/core/src/components/dialogs/ChemicalPropertiesResultWindowApp'
import { ErrorBoundary } from '../../../packages/core/src/components/ErrorBoundary'
import '../../../packages/core/src/styles/tokens.css'
import './linuxSave.css'
import '../../../packages/core/src/styles.css'
import '../../../packages/core/src/styles/editor-layout.css'
import '../../../packages/core/src/styles/app-shell.css'

declare const __BUILD_DIAGNOSTICS__: boolean

const service = window.nmrResultApi?.officialPackage ?? window.desktopApi?.officialPackage
if (service) connectNmr(host => createNmrTrial({ ...host, service }), service)

const root = document.getElementById('root')!
const nmrResultApi = window.nmrResultApi
const propertiesResultApi = window.propertiesResultApi

if (nmrResultApi) {
  // B7-09B：只读结果窗只挂载核磁结果视图；不初始化编辑器、文档、语言或安装相关服务。
  document.body.classList.add('nmr-result-body')
  ReactDOM.createRoot(root).render(<ErrorBoundary><NmrResultWindowApp api={nmrResultApi} /></ErrorBoundary>)
} else if (propertiesResultApi) {
  document.body.classList.add('properties-result-body')
  ReactDOM.createRoot(root).render(<ErrorBoundary><ChemicalPropertiesResultWindowApp api={propertiesResultApi} /></ErrorBoundary>)
} else {
  const platform = createElectronPlatform(window.desktopApi.officeAvailable, window.desktopApi.keyPlatform)
  initPlatform(platform)
  if (__BUILD_DIAGNOSTICS__) {
    void import('../../../packages/core/src/services/document/formulaDiagnostics').then(({ createFormulaProbe }) => {
      Object.assign(window, { __MOLDESIGN_DIAG_FORMULA__: createFormulaProbe() })
    })
  }
  void initializeLanguage(platform.store).then(() => {
    ReactDOM.createRoot(root).render(<ErrorBoundary><App /></ErrorBoundary>)
  })
}
