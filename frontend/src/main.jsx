import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import '@fontsource-variable/inter'
import '@fontsource-variable/plus-jakarta-sans'
import { initAnalytics } from './lib/analytics'
import { initTheme } from './lib/theme'
import { initVercelInsights } from './lib/vercelInsights'
import './styles.css'
import './shell.css'

initTheme() // before the first render, so the page never flashes the wrong theme
initAnalytics() // loads Google Analytics only if the visitor already accepted it
initVercelInsights() // Vercel Web Analytics + Speed Insights, only on Vercel builds
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
