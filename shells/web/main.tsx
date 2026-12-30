import { officialPackage } from './officialPackage'
import { connectNmr } from '../../packages/core/src/services/nmr/nmrOperation'
import { createNmrTrial } from '../../packages/core/src/plugins/officialNmr'
import { initializeLanguage } from '../../packages/core/src/i18n/initializeLanguage'
import ReactDOM from 'react-dom/client'
import App from '../../packages/core/src/App'
import { ErrorBoundary } from '../../packages/core/src/components/ErrorBoundary'
import { initPlatform } from '../../packages/core/src/platform'
import { createBrowserPlatform } from './browserPlatform'
import '../../packages/core/src/styles/tokens.css'
import '../../packages/core/src/styles.css'
import '../../packages/core/src/styles/editor-layout.css'
import '../../packages/core/src/styles/app-shell.css'

connectNmr(host => createNmrTrial({ ...host, service: officialPackage }), officialPackage)

const platform = createBrowserPlatform()
initPlatform(platform)
void initializeLanguage(platform.store).then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>)
})
