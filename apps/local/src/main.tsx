import './tailwind.css'
import 'material-symbols/outlined.css'
import '@xyflow/react/dist/style.css'
import '@tricc/editor/styles.css'
import './app.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import { DrawTriccThemeProvider } from '@tricc/editor'
import { registerAppShell } from '@tricc/app-shell'
import { App } from './App.js'
import { createLocalRuntime } from './adapters.js'

const local = createLocalRuntime()

// Once opened, the app starts without a connection too (no-op in `vite dev`).
void registerAppShell(import.meta.env.BASE_URL)

// Static hosts without a fallback route (GitHub Pages) cannot serve `/project/…` on reload,
// so that build keeps the route in the hash instead.
const Router = import.meta.env.VITE_HASH_ROUTER === 'true' ? HashRouter : BrowserRouter

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <DrawTriccThemeProvider>
      <Router basename={Router === BrowserRouter ? import.meta.env.BASE_URL : undefined}>
        <App local={local} />
      </Router>
    </DrawTriccThemeProvider>
  </StrictMode>,
)
