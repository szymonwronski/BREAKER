import { useEffect } from 'react'
import { useBreakerSync } from './sync/useBreakerSync.ts'

const FAVICON_ID = 'brk-favicon'
const FAVICON_HREF = '/icons/favicon.svg'
const ALERT_FAVICON_HREF = '/icons/favicon-alert.svg'

/**
 * Swaps the tab icon (`#brk-favicon` in index.html) to the orange-corner variant while a cascade is
 * forecast, and back once the forecast is nominal again (e.g. after Shift+R): a background tab shows
 * that something is failing. "Cascade" is the same signal as the triage rail: a non-empty urgency queue.
 */
export function AlertFavicon() {
  const { simulationResult } = useBreakerSync()
  const alert = simulationResult.urgencyQueue.length > 0

  useEffect(() => {
    const link = document.getElementById(FAVICON_ID)
    if (!(link instanceof HTMLLinkElement)) return
    link.setAttribute('href', alert ? ALERT_FAVICON_HREF : FAVICON_HREF)
    return () => link.setAttribute('href', FAVICON_HREF)
  }, [alert])

  return null
}
