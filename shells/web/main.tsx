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

const platform = createBrowserPlatform()
initPlatform(platform)
void initializeLanguage(platform.store).then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>)
})
