/**
 * BREAKER — Dev-time generator for the bundled offline basemap (T07).
 *
 *   bun run scripts/build-warsaw-geojson.ts [--cache <path>] [--refresh]
 *
 * Downloads OpenStreetMap data ONCE via the public Overpass API (developer machine only —
 * the app itself never makes this request), then clips, simplifies, rounds and rewinds it
 * into `public/warsaw.geojson`. Polygon rings are written CLOCKWISE (d3-geo order, the
 * opposite of RFC 7946), otherwise d3 treats each polygon as "the globe minus the polygon".
 *
 * Data © OpenStreetMap contributors, available under the ODbL.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import bboxClip from '@turf/bbox-clip'
import rewind from '@turf/rewind'
import simplify from '@turf/simplify'
import { geoArea, geoCentroid } from 'd3-geo'
import osmtogeojson from 'osmtogeojson'
import type { Feature, FeatureCollection, Geometry, LineString, MultiLineString, MultiPolygon, Polygon, Position } from 'geojson'

export const BBOX = { west: 20.94, south: 52.19, east: 21.1, north: 52.32 } as const

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter'
const USER_AGENT = 'BREAKER-basemap-builder/1.0'
const OUTPUT = resolve(import.meta.dir, '../public/warsaw.geojson')
const COORD_DECIMALS = 5
/** Douglas-Peucker tolerance in degrees (~1e-4 deg = ~7-11 m in Warsaw). */
const TOLERANCE = { water: 0.00008, district: 0.00015, bridge: 0.00002, arterial: 0.0001 } as const
/** Drop clipped water slivers smaller than this many steradians (~0.002 km^2). */
const MIN_WATER_AREA_SR = 5e-11

const DISTRICTS = ['Śródmieście', 'Wola', 'Praga-Północ', 'Praga-Południe', 'Targówek', 'Żoliborz'] as const

const BRIDGES: Readonly<Record<string, string>> = {
  'Most Gdański': 'Most Gdański',
  'Most Śląsko-Dąbrowski': 'Most Śląsko-Dąbrowski',
  'Most Świętokrzyski': 'Most Świętokrzyski',
  'Most Księcia Józefa Poniatowskiego': 'Most Poniatowskiego',
  'Most Łazienkowski': 'Most Łazienkowski',
}

/** OSM street name -> display arterial. */
function arterialFor(osmName: string): string | null {
  if (/Solidarności/.test(osmName)) return 'Al. Solidarności'
  if (osmName === 'Aleje Jerozolimskie') return 'Al. Jerozolimskie'
  if (/^Wybrzeże (Gdańskie|Gdyńskie|Kościuszkowskie|Szczecińskie|Helskie)$/.test(osmName) || osmName === 'Tunel Wisłostrady')
    return 'Wisłostrada'
  if (osmName === 'Marszałkowska') return 'Marszałkowska'
  if (osmName === 'Targowa') return 'Targowa'
  if (osmName === 'Jagiellońska') return 'Jagiellońska'
  if (osmName === 'Toruńska' || osmName === 'Aleja Armii Krajowej') return 'Trasa Toruńska'
  return null
}

export type BasemapLayer = 'water' | 'district' | 'bridge' | 'arterial'

function buildQuery(): string {
  const b = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`
  const districtRe = DISTRICTS.join('|')
  const bridgeRe = Object.keys(BRIDGES).join('|')
  return `[out:json][timeout:180][bbox:${b}];
(
  relation["natural"="water"]["water"="river"];
  way["natural"="water"]["water"="river"];
  way["waterway"="canal"]["name"="Kanał Żerański"];
  relation["boundary"="administrative"]["admin_level"="9"]["name"~"^(${districtRe})$"];
  way["man_made"="bridge"]["name"~"^(${bridgeRe})$"];
  way["highway"~"^(motorway|trunk|primary|secondary)$"]["name"~"Solidarności|^Aleje Jerozolimskie$|^Wybrzeże |^Tunel Wisłostrady$|^Marszałkowska$|^Targowa$|^Jagiellońska$|^Toruńska$|^Aleja Armii Krajowej$"];
);
out body;
>;
out skel qt;`
}

async function fetchOverpass(query: string): Promise<unknown> {
  let delayMs = 5000
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
      })
      const text = await res.text()
      // Busy servers answer 429/504 or truncate the body mid-stream; only accept complete JSON.
      const json = JSON.parse(text) as { elements?: unknown[]; remark?: string }
      if (!res.ok || !Array.isArray(json.elements) || json.remark?.includes('error')) {
        throw new Error(`HTTP ${res.status} ${json.remark ?? ''}`)
      }
      return json
    } catch (err) {
      console.warn(`Overpass attempt ${attempt} failed (${(err as Error).message.slice(0, 80)}); retry in ${delayMs / 1000}s`)
      await Bun.sleep(delayMs)
      delayMs *= 2
    }
  }
  throw new Error('Overpass API unavailable after 6 attempts')
}

/* ============================================================================
 * Geometry post-processing
 * ========================================================================== */

const round = (v: number) => Math.round(v * 10 ** COORD_DECIMALS) / 10 ** COORD_DECIMALS

function roundRing(ring: Position[], closed: boolean): Position[] {
  const out: Position[] = []
  for (const p of ring) {
    const q: Position = [round(p[0]!), round(p[1]!)]
    const last = out[out.length - 1]
    if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q)
  }
  if (closed && out.length > 0) {
    const [first, last] = [out[0]!, out[out.length - 1]!]
    if (first[0] !== last[0] || first[1] !== last[1]) out.push([...first])
  }
  return out
}

function polygonsOf(g: Geometry): Position[][][] {
  if (g.type === 'Polygon') return [g.coordinates]
  if (g.type === 'MultiPolygon') return g.coordinates
  return []
}

function linesOf(g: Geometry): Position[][] {
  if (g.type === 'LineString') return [g.coordinates]
  if (g.type === 'MultiLineString') return g.coordinates
  return []
}

function cleanPolygons(features: Feature[], tolerance: number, minAreaSr = 0): MultiPolygon | null {
  const polys: Position[][][] = []
  for (const f of features) {
    const clipped = bboxClip(f as Feature<Polygon | MultiPolygon>, [BBOX.west, BBOX.south, BBOX.east, BBOX.north])
    const simple = simplify(clipped, { tolerance, highQuality: true })
    for (const poly of polygonsOf(simple.geometry)) {
      const rings = poly.map((r) => roundRing(r, true)).filter((r) => r.length >= 4)
      if (rings.length === 0) continue
      const candidate: Polygon = { type: 'Polygon', coordinates: rings }
      // Area check on the RFC-wound ring (turf output) before rewinding for d3.
      const rfc = rewind(candidate) as Polygon
      if (geoArea({ type: 'Polygon', coordinates: rfc.coordinates.map((r) => [...r].reverse()) }) < minAreaSr) continue
      polys.push(rings)
    }
  }
  if (polys.length === 0) return null
  // d3-geo winding: exterior clockwise, holes counter-clockwise (= RFC 7946 reversed).
  return rewind({ type: 'MultiPolygon', coordinates: polys }, { reverse: true }) as MultiPolygon
}

function cleanLines(features: Feature[], tolerance: number): MultiLineString | null {
  const lines: Position[][] = []
  for (const f of features) {
    const clipped = bboxClip(f as Feature<LineString | MultiLineString>, [BBOX.west, BBOX.south, BBOX.east, BBOX.north])
    const simple = simplify(clipped, { tolerance, highQuality: true })
    for (const line of linesOf(simple.geometry)) {
      const rounded = roundRing(line, false)
      if (rounded.length >= 2) lines.push(rounded)
    }
  }
  return lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null
}

type OsmFeature = Feature<Geometry, { tags?: Record<string, string> } & Record<string, unknown>>

function tagsOf(f: OsmFeature): Record<string, string> {
  return (f.properties?.tags as Record<string, string> | undefined) ?? (f.properties as Record<string, string>)
}

export function buildBasemap(osm: unknown, generatedAt: string): FeatureCollection {
  const all = (osmtogeojson(osm as Parameters<typeof osmtogeojson>[0]) as FeatureCollection).features as OsmFeature[]
  const isArea = (f: OsmFeature) => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'
  const isLine = (f: OsmFeature) => f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString'
  const out: Feature[] = []

  const river = cleanPolygons(
    all.filter((f) => isArea(f) && tagsOf(f).natural === 'water' && tagsOf(f).water === 'river'),
    TOLERANCE.water,
    MIN_WATER_AREA_SR,
  )
  if (!river) throw new Error('No Vistula water polygons found')
  out.push({ type: 'Feature', properties: { layer: 'water', kind: 'river', name: 'Wisła' }, geometry: river })

  const canal = cleanLines(
    all.filter((f) => isLine(f) && tagsOf(f).waterway === 'canal' && tagsOf(f).name === 'Kanał Żerański'),
    TOLERANCE.water,
  )
  if (!canal) throw new Error('No Żerań Canal geometry found')
  out.push({ type: 'Feature', properties: { layer: 'water', kind: 'canal', name: 'Kanał Żerański' }, geometry: canal })

  for (const name of DISTRICTS) {
    const geom = cleanPolygons(
      all.filter((f) => isArea(f) && tagsOf(f).boundary === 'administrative' && tagsOf(f).name === name),
      TOLERANCE.district,
    )
    if (!geom) throw new Error(`District not found: ${name}`)
    const [lng, lat] = geoCentroid(geom)
    out.push({
      type: 'Feature',
      properties: { layer: 'district', name, labelLngLat: [round(lng), round(lat)] },
      geometry: geom,
    })
  }

  for (const [osmName, name] of Object.entries(BRIDGES)) {
    const geom = cleanPolygons(
      all.filter((f) => isArea(f) && tagsOf(f).man_made === 'bridge' && tagsOf(f).name === osmName),
      TOLERANCE.bridge,
    )
    if (!geom) throw new Error(`Bridge not found: ${osmName}`)
    out.push({ type: 'Feature', properties: { layer: 'bridge', name }, geometry: geom })
  }

  const arterials = new Map<string, OsmFeature[]>()
  for (const f of all) {
    const tags = tagsOf(f)
    const name = isLine(f) && tags.highway && tags.name ? arterialFor(tags.name) : null
    if (name) arterials.set(name, [...(arterials.get(name) ?? []), f])
  }
  for (const [name, features] of [...arterials].sort(([a], [b]) => a.localeCompare(b, 'pl'))) {
    const geom = cleanLines(features, TOLERANCE.arterial)
    if (geom) out.push({ type: 'Feature', properties: { layer: 'arterial', name }, geometry: geom })
  }

  return {
    type: 'FeatureCollection',
    bbox: [BBOX.west, BBOX.south, BBOX.east, BBOX.north],
    attribution: '© OpenStreetMap contributors (ODbL)',
    generatedAt,
    features: out,
  } as FeatureCollection
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const cacheIdx = args.indexOf('--cache')
  const cachePath = cacheIdx >= 0 && args[cacheIdx + 1] ? resolve(args[cacheIdx + 1]!) : join(tmpdir(), 'breaker-osm-warsaw.json')

  let osm: unknown
  if (existsSync(cachePath) && !args.includes('--refresh')) {
    console.log(`Using cached OSM extract ${cachePath}`)
    osm = JSON.parse(readFileSync(cachePath, 'utf8'))
  } else {
    console.log('Downloading OSM extract from Overpass API (dev-time only)...')
    osm = await fetchOverpass(buildQuery())
    writeFileSync(cachePath, JSON.stringify(osm))
  }

  const basemap = buildBasemap(osm, new Date().toISOString().slice(0, 10))
  const json = JSON.stringify(basemap)
  writeFileSync(OUTPUT, json)
  const counts = basemap.features.reduce<Record<string, number>>((acc, f) => {
    const layer = String(f.properties?.layer)
    acc[layer] = (acc[layer] ?? 0) + 1
    return acc
  }, {})
  console.log(`Wrote ${OUTPUT} (${(json.length / 1024).toFixed(1)} KB)`, counts)
}

if (import.meta.main) await main()
