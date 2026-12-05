/**
 * BREAKER — Offline Warsaw basemap loader + SVG projection (T07).
 *
 * Pure helpers for the /hq map: parse the bundled `public/warsaw.geojson`
 * (same-origin, precached by the service worker — never an external tile server)
 * and map WGS84 node coordinates onto SVG (x, y) with `d3-geo` Mercator.
 */

import { geoMercator, geoPath, type GeoPath, type GeoProjection } from 'd3-geo'
import type { Feature, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson'
import { WARSAW_MCZK_INSTANCE, type InfrastructureNode, type ZoneId } from '../../contracts/index.ts'

export const WARSAW_BASEMAP_URL = '/warsaw.geojson'

/** Coverage of the bundled basemap: central/northern Warsaw. */
export const WARSAW_BBOX = { west: 20.94, south: 52.19, east: 21.1, north: 52.32 } as const

export type BasemapLayer = 'water' | 'district' | 'bridge' | 'arterial'

export interface BasemapFeatureProperties {
  readonly layer: BasemapLayer
  readonly name: string
  /** Water only: the Vistula polygon vs the Żerań Canal line. */
  readonly kind?: 'river' | 'canal'
  /** District only: label anchor `[lng, lat]`. */
  readonly labelLngLat?: readonly [number, number]
}

export type BasemapGeometry = Polygon | MultiPolygon | LineString | MultiLineString
export type BasemapFeature = Feature<BasemapGeometry, BasemapFeatureProperties>

export interface WarsawBasemap {
  readonly attribution: string
  readonly generatedAt: string
  readonly water: readonly BasemapFeature[]
  readonly districts: readonly BasemapFeature[]
  readonly bridges: readonly BasemapFeature[]
  readonly arterials: readonly BasemapFeature[]
}

export interface SvgPoint {
  readonly x: number
  readonly y: number
}

export interface WarsawProjection {
  readonly width: number
  readonly height: number
  readonly projection: GeoProjection
  /** SVG `d` generator for basemap features. */
  readonly path: GeoPath
  readonly project: (lng: number, lat: number) => SvgPoint
  /** Every node (not only the filtered zone) keyed by `node.id`. */
  readonly nodePositions: Readonly<Record<string, SvgPoint>>
}

export interface WarsawProjectionOptions {
  /** Defaults to the seeded `WARSAW_MCZK_INSTANCE` nodes (pass imported topology nodes here). */
  readonly nodes?: readonly InfrastructureNode[]
  /** Viewport inset in px; defaults to 6% of the shorter side (min 16 px). */
  readonly padding?: number
}

/** Smallest fitted span in degrees, so a single-node zone does not zoom to infinity. */
const MIN_SPAN_DEG = 0.01

const POLYGON_TYPES = new Set(['Polygon', 'MultiPolygon'])
const LINE_TYPES = new Set(['LineString', 'MultiLineString'])

const GEOMETRY_TYPES_BY_LAYER: Readonly<Record<BasemapLayer, ReadonlySet<string>>> = {
  water: new Set([...POLYGON_TYPES, ...LINE_TYPES]),
  district: POLYGON_TYPES,
  bridge: POLYGON_TYPES,
  arterial: LINE_TYPES,
}

/**
 * Fits a Mercator projection so every node of `zoneFilter` (or all nodes for 'ALL')
 * sits inside the padded viewport. The basemap extends beyond the fit, filling the edges.
 */
export function createWarsawProjection(
  width: number,
  height: number,
  zoneFilter: ZoneId | 'ALL' = 'ALL',
  options: WarsawProjectionOptions = {}
): WarsawProjection {
  const nodes = options.nodes ?? WARSAW_MCZK_INSTANCE.nodes
  const padding = options.padding ?? Math.max(16, Math.round(Math.min(width, height) * 0.06))
  if (!(width > 2 * padding) || !(height > 2 * padding)) {
    throw new RangeError(`Viewport ${width}x${height} is too small for padding ${padding}`)
  }

  const zoneNodes = zoneFilter === 'ALL' ? nodes : nodes.filter((n) => n.zone === zoneFilter)
  // Unknown/empty zone (e.g. imported topology) falls back to all nodes; no nodes -> whole basemap.
  const fitNodes = zoneNodes.length > 0 ? zoneNodes : nodes
  const [west, south, east, north] =
    fitNodes.length > 0
      ? paddedBounds(fitNodes)
      : [WARSAW_BBOX.west, WARSAW_BBOX.south, WARSAW_BBOX.east, WARSAW_BBOX.north]

  const projection = geoMercator().fitExtent(
    [
      [padding, padding],
      [width - padding, height - padding],
    ],
    {
      type: 'MultiPoint',
      coordinates: [
        [west, south],
        [east, north],
      ],
    }
  )

  const project = (lng: number, lat: number): SvgPoint => {
    const [x, y] = projection([lng, lat]) ?? [Number.NaN, Number.NaN]
    return { x, y }
  }

  const nodePositions: Record<string, SvgPoint> = {}
  for (const n of nodes) nodePositions[n.id] = project(n.lng, n.lat)

  return { width, height, projection, path: geoPath(projection), project, nodePositions }
}

function paddedBounds(nodes: readonly InfrastructureNode[]): [number, number, number, number] {
  const lngs = nodes.map((n) => n.lng)
  const lats = nodes.map((n) => n.lat)
  const expand = (min: number, max: number): [number, number] => {
    const grow = Math.max(0, MIN_SPAN_DEG - (max - min)) / 2
    return [min - grow, max + grow]
  }
  const [west, east] = expand(Math.min(...lngs), Math.max(...lngs))
  const [south, north] = expand(Math.min(...lats), Math.max(...lats))
  return [west, south, east, north]
}

/* ============================================================================
 * Basemap parsing / loading
 * ========================================================================== */

/** Validates raw `warsaw.geojson` content and groups features by layer. Throws on malformed input. */
export function parseWarsawBasemap(raw: unknown): WarsawBasemap {
  const data = typeof raw === 'string' ? parseJson(raw) : raw
  if (!isRecord(data) || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error('Basemap must be a GeoJSON FeatureCollection')
  }
  if (typeof data.attribution !== 'string' || data.attribution.length === 0) {
    throw new Error('Basemap is missing its OpenStreetMap attribution')
  }

  const grouped: Record<BasemapLayer, BasemapFeature[]> = { water: [], district: [], bridge: [], arterial: [] }
  data.features.forEach((feature: unknown, i: number) => {
    const f = validateFeature(feature, i)
    grouped[f.properties.layer].push(f)
  })

  return {
    attribution: data.attribution,
    generatedAt: typeof data.generatedAt === 'string' ? data.generatedAt : '',
    water: grouped.water,
    districts: grouped.district,
    bridges: grouped.bridge,
    arterials: grouped.arterial,
  }
}

function validateFeature(feature: unknown, index: number): BasemapFeature {
  const where = `Basemap feature #${index}`
  if (!isRecord(feature) || feature.type !== 'Feature') throw new Error(`${where} is not a GeoJSON Feature`)
  const props = feature.properties
  const geometry = feature.geometry
  if (!isRecord(props) || typeof props.name !== 'string') throw new Error(`${where} has no name`)
  const layer = props.layer
  if (typeof layer !== 'string' || !(layer in GEOMETRY_TYPES_BY_LAYER)) {
    throw new Error(`${where} (${props.name}) has unknown layer "${String(layer)}"`)
  }
  if (!isRecord(geometry) || typeof geometry.type !== 'string' || !Array.isArray(geometry.coordinates)) {
    throw new Error(`${where} (${props.name}) has no geometry`)
  }
  if (!GEOMETRY_TYPES_BY_LAYER[layer as BasemapLayer].has(geometry.type)) {
    throw new Error(`${where} (${props.name}): ${geometry.type} is not allowed on layer "${layer}"`)
  }
  if (layer === 'district') {
    const label = props.labelLngLat
    if (!Array.isArray(label) || label.length !== 2 || !label.every((v) => typeof v === 'number')) {
      throw new Error(`${where} (${props.name}) district needs labelLngLat [lng, lat]`)
    }
  }
  return feature as unknown as BasemapFeature
}

/** Loads the bundled basemap from the same origin (served from the service worker cache offline). */
export async function loadWarsawBasemap(
  fetchImpl: typeof fetch = fetch,
  url: string = WARSAW_BASEMAP_URL
): Promise<WarsawBasemap> {
  const res = await fetchImpl(url)
  if (!res.ok) throw new Error(`Failed to load basemap ${url}: HTTP ${res.status}`)
  return parseWarsawBasemap(await res.text())
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('Basemap is not valid JSON')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
