import { describe, expect, test } from 'bun:test'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { geoArea, geoCentroid, geoContains } from 'd3-geo'
import type { MultiPolygon, Position } from 'geojson'
import { WARSAW_MCZK_INSTANCE, type InfrastructureNode, type ZoneId } from '../../../contracts/index.ts'
import {
  WARSAW_BBOX,
  createWarsawProjection,
  loadWarsawBasemap,
  parseWarsawBasemap,
  type BasemapFeature,
} from '../geoProjection.ts'

const GEOJSON_PATH = resolve(import.meta.dir, '../../../public/warsaw.geojson')
const RAW = readFileSync(GEOJSON_PATH, 'utf8')
const BASEMAP = parseWarsawBasemap(RAW)
const NODES = WARSAW_MCZK_INSTANCE.nodes
const ZONES: readonly ZoneId[] = ['PRAGA_POLNOC', 'TARGOWEK', 'SRODMIESCIE']
const VIEWPORTS = [
  [1920, 1080],
  [1440, 900],
  [390, 844],
] as const

const byZone = (zone: ZoneId) => NODES.filter((n) => n.zone === zone)
const allFeatures = () => [...BASEMAP.water, ...BASEMAP.districts, ...BASEMAP.bridges, ...BASEMAP.arterials]

function polygonsOf(f: BasemapFeature): Position[][][] {
  const g = f.geometry
  if (g.type === 'Polygon') return [g.coordinates]
  if (g.type === 'MultiPolygon') return g.coordinates
  return []
}

/**
 * Main Vistula channel = all large river polygons. OSM splits the river area into adjacent
 * chunks; tiny clipped slivers (< ~0.04 km^2) are ignored for bank-side checks.
 */
const RIVER = BASEMAP.water.find((f) => f.properties.kind === 'river')!
const MIN_CHANNEL_AREA_SR = 1e-9
const MAIN_CHANNEL: MultiPolygon = {
  type: 'MultiPolygon',
  coordinates: polygonsOf(RIVER).filter((p) => geoArea({ type: 'Polygon', coordinates: p }) > MIN_CHANNEL_AREA_SR),
}

/** West/east river edge at a latitude: extreme crossings of the channel's outer rings. */
function riverSpanAt(lat: number): { west: number; east: number } {
  const crossings: number[] = []
  for (const polygon of MAIN_CHANNEL.coordinates) {
    const ring = polygon[0]!
    for (let i = 0; i < ring.length - 1; i++) {
      const [x1, y1] = ring[i] as [number, number]
      const [x2, y2] = ring[i + 1] as [number, number]
      if ((y1 <= lat && y2 > lat) || (y2 <= lat && y1 > lat)) {
        crossings.push(x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1))
      }
    }
  }
  expect(crossings.length).toBeGreaterThanOrEqual(2)
  return { west: Math.min(...crossings), east: Math.max(...crossings) }
}

describe('public/warsaw.geojson', () => {
  test('parses cleanly and stays under 250 KB (target 200 KB)', () => {
    const bytes = statSync(GEOJSON_PATH).size
    expect(bytes).toBeLessThan(200 * 1024)
    expect(JSON.parse(RAW).type).toBe('FeatureCollection')
    expect(BASEMAP.attribution).toContain('OpenStreetMap')
    expect(BASEMAP.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('contains every required layer feature', () => {
    const names = (features: readonly BasemapFeature[]) => features.map((f) => f.properties.name).sort()
    expect(names(BASEMAP.water)).toEqual(['Kanał Żerański', 'Wisła'])
    expect(names(BASEMAP.districts)).toEqual(
      ['Praga-Południe', 'Praga-Północ', 'Targówek', 'Wola', 'Śródmieście', 'Żoliborz'].sort(),
    )
    expect(names(BASEMAP.bridges)).toEqual(
      ['Most Gdański', 'Most Poniatowskiego', 'Most Łazienkowski', 'Most Śląsko-Dąbrowski', 'Most Świętokrzyski'].sort(),
    )
    expect(BASEMAP.arterials.length).toBeGreaterThanOrEqual(5)
    expect(names(BASEMAP.arterials)).toContain('Wisłostrada')
  })

  test('every coordinate lies inside the declared bounding box with 5-decimal precision', () => {
    const visit = (value: unknown): void => {
      if (Array.isArray(value) && typeof value[0] === 'number') {
        const [lng, lat] = value as [number, number]
        expect(lng).toBeGreaterThanOrEqual(WARSAW_BBOX.west)
        expect(lng).toBeLessThanOrEqual(WARSAW_BBOX.east)
        expect(lat).toBeGreaterThanOrEqual(WARSAW_BBOX.south)
        expect(lat).toBeLessThanOrEqual(WARSAW_BBOX.north)
        expect(Math.round(lng * 1e5) / 1e5).toBe(lng)
      } else if (Array.isArray(value)) {
        value.forEach(visit)
      }
    }
    for (const f of allFeatures()) visit(f.geometry.coordinates)
  })

  test('polygons use d3-geo winding (each covers a tiny area, not the whole globe)', () => {
    const WHOLE_SPHERE = 4 * Math.PI
    for (const f of [...BASEMAP.districts, ...BASEMAP.bridges, RIVER]) {
      const area = geoArea(f)
      expect({ name: f.properties.name, tiny: area > 0 && area < 1e-5 }).toEqual({ name: f.properties.name, tiny: true })
      expect(area).toBeLessThan(WHOLE_SPHERE / 1e6)
    }
  })

  test('district label anchors fall inside their districts', () => {
    for (const d of BASEMAP.districts) {
      expect({ name: d.properties.name, inside: geoContains(d, d.properties.labelLngLat as [number, number]) }).toEqual({
        name: d.properties.name,
        inside: true,
      })
    }
  })
})

describe('river geometry vs seeded node coordinates', () => {
  test('no infrastructure node lies inside the Vistula', () => {
    for (const n of NODES) {
      expect({ id: n.id, inRiver: geoContains(RIVER, [n.lng, n.lat]) }).toEqual({ id: n.id, inRiver: false })
    }
  })

  test('right-bank zones are east of the river, Śródmieście is west, at each node latitude', () => {
    const side = (n: InfrastructureNode) => {
      const span = riverSpanAt(n.lat)
      return n.lng > span.east ? 'EAST' : n.lng < span.west ? 'WEST' : 'IN_RIVER_SPAN'
    }
    for (const n of [...byZone('PRAGA_POLNOC'), ...byZone('TARGOWEK')]) {
      expect({ id: n.id, side: side(n) }).toEqual({ id: n.id, side: 'EAST' })
    }
    for (const n of byZone('SRODMIESCIE')) {
      expect({ id: n.id, side: side(n) }).toEqual({ id: n.id, side: 'WEST' })
    }
  })

  test('every bridge spans the river: centre over water, ends on both banks', () => {
    for (const b of BASEMAP.bridges) {
      const name = b.properties.name
      expect({ name, centreOverWater: geoContains(MAIN_CHANNEL, geoCentroid(b)) }).toEqual({ name, centreOverWater: true })
      const vertices = polygonsOf(b).flat(2) as [number, number][]
      const west = vertices.reduce((a, v) => (v[0] < a[0] ? v : a))
      const east = vertices.reduce((a, v) => (v[0] > a[0] ? v : a))
      expect({ name, reachesWestBank: west[0] <= riverSpanAt(west[1]).west + 0.0005 }).toEqual({ name, reachesWestBank: true })
      expect({ name, reachesEastBank: east[0] >= riverSpanAt(east[1]).east - 0.0005 }).toEqual({ name, reachesEastBank: true })
    }
  })
})

describe('createWarsawProjection', () => {
  test('all 22 nodes project inside the viewport for every screen size', () => {
    expect(NODES).toHaveLength(22)
    for (const [w, h] of VIEWPORTS) {
      const { nodePositions } = createWarsawProjection(w, h)
      expect(Object.keys(nodePositions)).toHaveLength(22)
      for (const n of NODES) {
        const p = nodePositions[n.id]!
        expect({ id: n.id, w, inside: p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h }).toEqual({ id: n.id, w, inside: true })
      }
    }
  })

  test('fit uses the padded viewport: extreme nodes touch the padding, none cross it', () => {
    const w = 1440
    const h = 900
    const pad = 40
    const { nodePositions } = createWarsawProjection(w, h, 'ALL', { padding: pad })
    const xs = Object.values(nodePositions).map((p) => p.x)
    const ys = Object.values(nodePositions).map((p) => p.y)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(pad - 1e-6)
    expect(Math.max(...xs)).toBeLessThanOrEqual(w - pad + 1e-6)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(pad - 1e-6)
    expect(Math.max(...ys)).toBeLessThanOrEqual(h - pad + 1e-6)
    // Tight fit on at least one axis.
    const touchesX = Math.abs(Math.min(...xs) - pad) < 1 && Math.abs(Math.max(...xs) - (w - pad)) < 1
    const touchesY = Math.abs(Math.min(...ys) - pad) < 1 && Math.abs(Math.max(...ys) - (h - pad)) < 1
    expect(touchesX || touchesY).toBe(true)
  })

  test('Praga nodes have greater x than left-bank Śródmieście/Wola nodes', () => {
    for (const [w, h] of VIEWPORTS) {
      const { nodePositions } = createWarsawProjection(w, h)
      const pragaMinX = Math.min(...byZone('PRAGA_POLNOC').map((n) => nodePositions[n.id]!.x))
      const leftBankMaxX = Math.max(...byZone('SRODMIESCIE').map((n) => nodePositions[n.id]!.x))
      expect(pragaMinX).toBeGreaterThan(leftBankMaxX)
    }
  })

  test('north is up: Targówek nodes project above Śródmieście nodes', () => {
    const { nodePositions } = createWarsawProjection(1440, 900)
    const targowekMaxY = Math.max(...byZone('TARGOWEK').map((n) => nodePositions[n.id]!.y))
    const srodMinY = Math.min(...byZone('SRODMIESCIE').map((n) => nodePositions[n.id]!.y))
    expect(targowekMaxY).toBeLessThan(srodMinY)
  })

  test('zone filter zooms onto that zone, keeping its nodes inside the viewport', () => {
    const all = createWarsawProjection(1440, 900)
    for (const zone of ZONES) {
      const zoomed = createWarsawProjection(1440, 900, zone)
      expect(zoomed.projection.scale()).toBeGreaterThan(all.projection.scale())
      for (const n of byZone(zone)) {
        const p = zoomed.nodePositions[n.id]!
        expect({ id: n.id, inside: p.x >= 0 && p.x <= 1440 && p.y >= 0 && p.y <= 900 }).toEqual({ id: n.id, inside: true })
      }
    }
  })

  test('single-node and empty zones degrade gracefully', () => {
    const lone = NODES.slice(0, 1)
    const single = createWarsawProjection(800, 600, 'PRAGA_POLNOC', { nodes: lone })
    const p = single.nodePositions[lone[0]!.id]!
    expect(Number.isFinite(single.projection.scale())).toBe(true)
    expect(p.x).toBeCloseTo(400, 0)
    expect(p.y).toBeCloseTo(300, 0)

    // Zone without nodes falls back to fitting all nodes.
    const fallback = createWarsawProjection(800, 600, 'TARGOWEK', { nodes: byZone('SRODMIESCIE') })
    expect(fallback.projection.scale()).toBeCloseTo(createWarsawProjection(800, 600, 'ALL', { nodes: byZone('SRODMIESCIE') }).projection.scale())

    // No nodes at all: fits the basemap bounding box.
    const empty = createWarsawProjection(800, 600, 'ALL', { nodes: [] })
    const corner = empty.project(WARSAW_BBOX.west, WARSAW_BBOX.north)
    expect(corner.x).toBeGreaterThanOrEqual(0)
    expect(corner.y).toBeGreaterThanOrEqual(0)
  })

  test('path generator renders basemap features to SVG path data', () => {
    const { path } = createWarsawProjection(1440, 900)
    for (const f of allFeatures()) {
      const d = path(f)
      expect({ name: f.properties.name, ok: typeof d === 'string' && d.startsWith('M') && !d.includes('NaN') }).toEqual({
        name: f.properties.name,
        ok: true,
      })
    }
  })

  test('rejects viewports smaller than the padding', () => {
    expect(() => createWarsawProjection(20, 600, 'ALL', { padding: 16 })).toThrow(RangeError)
    expect(() => createWarsawProjection(Number.NaN, 600)).toThrow(RangeError)
  })
})

describe('parseWarsawBasemap / loadWarsawBasemap', () => {
  const base = JSON.parse(RAW) as { features: Record<string, unknown>[] } & Record<string, unknown>
  const withFeature = (patch: (f: Record<string, unknown>) => Record<string, unknown>) => ({
    ...base,
    features: [patch(structuredClone(base.features[0]!))],
  })

  test('accepts a raw JSON string and an object identically', () => {
    expect(parseWarsawBasemap(base)).toEqual(BASEMAP)
  })

  test('rejects malformed input with descriptive errors', () => {
    expect(() => parseWarsawBasemap('{not json')).toThrow(/not valid JSON/)
    expect(() => parseWarsawBasemap({ type: 'Feature' })).toThrow(/FeatureCollection/)
    expect(() => parseWarsawBasemap({ ...base, attribution: undefined })).toThrow(/attribution/)
    expect(() =>
      parseWarsawBasemap(withFeature((f) => ({ ...f, properties: { ...(f.properties as object), layer: 'tiles' } }))),
    ).toThrow(/unknown layer/)
    expect(() => parseWarsawBasemap(withFeature((f) => ({ ...f, geometry: null })))).toThrow(/no geometry/)
    expect(() =>
      parseWarsawBasemap(withFeature((f) => ({ ...f, properties: { layer: 'arterial', name: 'X' } }))),
    ).toThrow(/not allowed on layer "arterial"/)
    const district = base.features.find((f) => (f.properties as { layer: string }).layer === 'district')!
    expect(() =>
      parseWarsawBasemap({ ...base, features: [{ ...district, properties: { layer: 'district', name: 'Wola' } }] }),
    ).toThrow(/labelLngLat/)
  })

  test('loads from the same-origin URL via the injected fetch', async () => {
    const requested: string[] = []
    const fakeFetch = (async (input: string | URL | Request) => {
      requested.push(String(input))
      return new Response(RAW, { status: 200 })
    }) as typeof fetch
    expect(await loadWarsawBasemap(fakeFetch)).toEqual(BASEMAP)
    expect(requested).toEqual(['/warsaw.geojson'])
  })

  test('surfaces HTTP failures', async () => {
    const notFound = (async () => new Response('missing', { status: 404 })) as unknown as typeof fetch
    await expect(loadWarsawBasemap(notFound)).rejects.toThrow(/HTTP 404/)
  })
})

describe('offline guarantee', () => {
  test('module and basemap reference no external hosts', () => {
    const source = readFileSync(resolve(import.meta.dir, '../geoProjection.ts'), 'utf8')
    expect(source.match(/https?:\/\//g)).toBeNull()
    expect(RAW.match(/https?:\/\//g)).toBeNull()
  })
})

