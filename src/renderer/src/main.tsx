import React from 'react'
import ReactDOM from 'react-dom/client'
// The font (MiSans) is bundled with the stylesheet rather than fetched: the app
// makes no requests that are not to a calendar provider (or the update check),
// and works offline.
import './styles/index.css'
import './i18n'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import TrayPanel from './components/TrayPanel'

const rootElement = document.getElementById('root')
const trayView = new URLSearchParams(window.location.search).get('tray')

if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        {trayView === 'agenda' || trayView === 'menu' ? <TrayPanel view={trayView} /> : <App />}
      </ErrorBoundary>
    </React.StrictMode>
  )
}

