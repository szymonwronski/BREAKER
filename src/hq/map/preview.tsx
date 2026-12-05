/**
 * Dev-only parity harness for the /hq map (T11). Served by Vite at `/src/hq/map/preview.html?step=n`;
 * never part of the production build (only `index.html` is an entry). It frames `WarsawMap` the way
 * design/hq/hq-1 does (52 px top bar, 460 px rail, 72 px scrubber) so screenshots line up.
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../index.css'
import { BreakerSyncProvider } from '../../sync/BreakerSyncProvider.tsx'
import { createBreakerSync } from '../../sync/createBreakerSync.ts'
import { BrkSprites } from '../../ui/index.ts'
import { WarsawMap } from '../WarsawMap.tsx'

const implementation = createBreakerSync(window.location)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BreakerSyncProvider implementation={implementation}>
      <BrkSprites />
      <div className="flex min-h-screen flex-col bg-canvas text-text">
        <header className="h-[52px] flex-none border-b border-line" />
        <div className="flex min-h-0 flex-auto flex-wrap">
          <div className="flex min-w-0 flex-[999_1_640px] flex-col border-r border-line">
            <WarsawMap />
            <div className="h-[72px] flex-none border-t border-line bg-canvas" />
          </div>
          <aside className="min-w-0 max-w-full flex-[1_1_460px] bg-panel" />
        </div>
      </div>
    </BreakerSyncProvider>
  </StrictMode>,
)
