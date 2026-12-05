import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { BreakerSyncProvider } from './sync/BreakerSyncProvider.tsx'
import { createBreakerSync } from './sync/createBreakerSync.ts'

const breakerSync = createBreakerSync(window.location)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BreakerSyncProvider implementation={breakerSync}>
      <App />
    </BreakerSyncProvider>
  </StrictMode>,
)
