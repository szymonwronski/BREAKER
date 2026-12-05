/**
 * BREAKER — loads the bundled `public/warsaw.geojson` once (same origin, precached by the service
 * worker). Only the geographic fallback (an imported topology) needs it; the seeded topology draws
 * the design plate and makes no request at all.
 */

import { useEffect, useState } from 'react'
import { loadWarsawBasemap, type WarsawBasemap } from '../geoProjection.ts'

let cached: Promise<WarsawBasemap> | null = null

export function useWarsawBasemap(enabled: boolean): WarsawBasemap | null {
  const [basemap, setBasemap] = useState<WarsawBasemap | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    cached ??= loadWarsawBasemap()
    cached.then(
      (loaded) => {
        if (live) setBasemap(loaded)
      },
      () => {
        cached = null // retry on the next mount; the map still draws nodes without a basemap
      },
    )
    return () => {
      live = false
    }
  }, [enabled])
  return enabled ? basemap : null
}

/** Also exported for tests and for an imported topology already parsed elsewhere. */
export const WARSAW_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)'
