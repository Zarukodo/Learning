import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { useI18nStore } from './stores/i18nStore'
import './stores/displaySettingsStore'

void useI18nStore.getState().initI18n()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
