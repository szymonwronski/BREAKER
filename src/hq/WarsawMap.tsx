/**
 * BREAKER — /hq tactical map (T11). design/hq/hq-0, hq-1, hq-3, hq-5 (map parts), design/README.md §7.
 *
 * A 980×796 schematic box centred on the dot ground. Layer order: dot ground → Praga-Północ zone →
 * dashed districts → Vistula scanlines → bridges → ticks → dormant links → halo at the failed source →
 * dependency edges → nodes → hospital rings → target brackets → HTML tags.
 *
 * Everything comes from `useBreakerSync()` and `useUiStore()`; the view model is `buildMapModel`.
 */

import { useId, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { cx } from '../ui/index.ts'
import type { WarsawBasemap } from './geoProjection.ts'
import { createWarsawProjection } from './geoProjection.ts'
import { NodeMarker } from './NodeMarker.tsx'
import { layoutFor } from './map/layout.ts'
import { buildMapModel, type EdgeState, type MapModel } from './map/mapModel.ts'
import { NodeTag } from './map/NodeTag.tsx'
import {
  BRIDGE_PATHS,
  DISTRICT_PATHS,
  DORMANT_LINK_PATHS,
  HALO_PATH,
  MINOR_SITES_PATH,
  PLATE_HEIGHT,
  PLATE_LABELS,
  PLATE_WIDTH,
  RIVER_BODY_PATH,
  RIVER_SCANLINES,
  TICKS_PATH,
  ZONE_PATH,
} from './map/plate.ts'
import { WARSAW_ATTRIBUTION, useWarsawBasemap } from './map/useWarsawBasemap.ts'

export interface WarsawMapProps {
  /**
   * Basemap for an imported topology (geographic fallback). Omit it to load `/warsaw.geojson` on
   * demand; the seeded topology never needs it.
   */
  readonly basemap?: WarsawBasemap | null
}

const ARROW_PATH = 'M0 0h2v2h2v2h-2v2h-2z'

const EDGE_CLASS: Record<EdgeState, string> = {
  dormant: 'stroke-text-2',
  active: 'stroke-alert',
  downstream: 'stroke-alert',
  severed: 'stroke-alert',
  rescue: 'stroke-rescue',
}

function edgeStyle(state: EdgeState, scrubbed: boolean) {
  switch (state) {
    case 'dormant':
      return { strokeWidth: 1, opacity: 0.45 }
    case 'active':
      return { strokeWidth: 2, opacity: scrubbed ? 0.85 : 1 }
    case 'downstream':
      return { strokeWidth: 2, opacity: scrubbed ? 0.85 : 0.55 }
    case 'severed':
      return { strokeWidth: 2, opacity: 0.4, strokeDasharray: '3 4' }
    case 'rescue':
      return { strokeWidth: 2, opacity: 0.85, strokeDasharray: '6 4' }
  }
}

export function WarsawMap({ basemap }: WarsawMapProps) {
  const sync = useBreakerSync()
  const ui = useUiStore(
    useShallow((s) => ({
      scrubberMinute: s.scrubberMinute,
      isHoveringIntervention: s.isHoveringIntervention,
      selectedNodeId: s.selectedNodeId,
      setSelectedNodeId: s.setSelectedNodeId,
    })),
  )
  const nodes = sync.instance.nodes
  const layout = useMemo(() => layoutFor(nodes), [nodes])
  const model = useMemo(
    () =>
      buildMapModel({
        instance: sync.instance,
        reconciledStates: sync.reconciledStates,
        simulationResult: sync.simulationResult,
        previewResult: sync.previewResult,
        catalogBaselineResult: sync.catalogBaselineResult,
        optimalPlan: sync.optimalPlan,
        dispatchedPlacements: sync.dispatchedPlacements,
        scrubberMinute: ui.scrubberMinute,
        isHoveringIntervention: ui.isHoveringIntervention,
        selectedNodeId: ui.selectedNodeId,
        layout,
      }),
    [sync, ui.scrubberMinute, ui.isHoveringIntervention, ui.selectedNodeId, layout],
  )
  const geographic = layout.kind === 'geographic'
  const loaded = useWarsawBasemap(geographic && basemap === undefined)
  const geoBasemap = geographic ? (basemap ?? loaded) : null
  const ids = useSvgIds()

  return (
    <div
      data-component="WarsawMap"
      data-state={model.state}
      data-layout={layout.kind}
      className="brk-map-ground relative h-full min-h-[600px] w-full flex-auto overflow-hidden text-text"
    >
      <div
        className="absolute left-1/2 top-1/2"
        style={{ width: PLATE_WIDTH, height: PLATE_HEIGHT, marginLeft: -PLATE_WIDTH / 2, marginTop: -PLATE_HEIGHT / 2 }}
      >
        <svg
          data-component="MapCanvas"
          data-state={model.state}
          role="img"
          aria-label={mapLabel(model)}
          width={PLATE_WIDTH}
          height={PLATE_HEIGHT}
          viewBox={`0 0 ${PLATE_WIDTH} ${PLATE_HEIGHT}`}
          className="absolute left-0 top-0 block"
          style={{ shapeRendering: 'crispEdges' }}
        >
          <defs>
            <pattern id={ids.dots} width="8" height="8" patternUnits="userSpaceOnUse">
              <rect x="3" y="3" width="2" height="2" fill="#ecebe4" opacity="0.05" />
            </pattern>
            <pattern id={ids.zone} width="8" height="8" patternUnits="userSpaceOnUse">
              <rect x="3" y="3" width="2" height="2" fill="#ecebe4" opacity="0.15" />
            </pattern>
            <pattern id={ids.hatch} width="10" height="10" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width="3" height="10" fill="#ff6b2c" opacity="0.3" />
            </pattern>
            {(['alert', 'rescue'] as const).map((tone) => (
              <marker
                key={tone}
                id={tone === 'alert' ? ids.arrowAlert : ids.arrowRescue}
                viewBox="0 0 4 6"
                refX="3"
                refY="3"
                markerWidth="8"
                markerHeight="12"
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d={ARROW_PATH} fill={tone === 'alert' ? '#ff6b2c' : '#5fd4f4'} />
              </marker>
            ))}
          </defs>

          <rect width={PLATE_WIDTH} height={PLATE_HEIGHT} fill={`url(#${ids.dots})`} />
          {geographic ? (
            <GeoBasemap basemap={geoBasemap} nodes={nodes} />
          ) : (
            <g data-component="MapPlate" data-state="schematic">
              <path d={ZONE_PATH} fill={`url(#${ids.zone})`} />
              {model.blackoutHatch && <path data-component="BlackoutHatch" data-state="on" d={ZONE_PATH} fill={`url(#${ids.hatch})`} />}
              {DISTRICT_PATHS.map((d) => (
                <path key={d.slice(0, 24)} d={d} className="fill-none stroke-text-3" strokeWidth={1} strokeDasharray="4 4" opacity={0.55} />
              ))}
              <path d={RIVER_BODY_PATH} className="fill-map" />
              {RIVER_SCANLINES.map((s) => (
                <path key={s.fill} d={s.d} fill={s.fill} opacity={s.opacity} />
              ))}
              {BRIDGE_PATHS.map((d) => (
                <g key={d}>
                  <path d={d} className="fill-none stroke-map" strokeWidth={6} />
                  <path d={d} className="fill-none stroke-text-3" strokeWidth={2} opacity={0.6} />
                </g>
              ))}
            </g>
          )}
          <path d={TICKS_PATH} className="fill-none stroke-text-3" strokeWidth={1} opacity={0.8} />
          {model.state === 'nominal' &&
            !geographic &&
            DORMANT_LINK_PATHS.map((d) => (
              <path key={d} d={d} className="fill-none stroke-text-3" strokeWidth={1} strokeDasharray="2 4" opacity={0.5} />
            ))}
          {!geographic && <path d={MINOR_SITES_PATH} className="fill-text-3" opacity={0.7} />}

          {model.halos.map((p) => (
            <path
              key={`${p.x},${p.y}`}
              data-component="FailureHalo"
              data-state="down"
              d={HALO_PATH}
              transform={`translate(${p.x} ${p.y})`}
              fill="#ff6b2c"
              opacity={model.haloOpacity}
            />
          ))}

          {model.edges.map((edge) => (
            <g key={edge.key} data-component="DependencyEdge" data-state={edge.state} data-from={edge.from} data-to={edge.to}>
              <path
                d={edge.d}
                className={cx('fill-none', EDGE_CLASS[edge.state])}
                style={edgeStyle(edge.state, model.state === 'scrubbed')}
                markerEnd={
                  edge.state === 'active' || edge.state === 'downstream'
                    ? `url(#${ids.arrowAlert})`
                    : edge.state === 'rescue'
                      ? `url(#${ids.arrowRescue})`
                      : undefined
                }
              />
              {edge.bars && (
                <path data-component="CutBars" data-state="severed" d={edge.bars} className="fill-none stroke-rescue" strokeWidth={3} strokeLinecap="square" />
              )}
            </g>
          ))}
        </svg>

        {!geographic &&
          PLATE_LABELS.map((label) => (
            <span
              key={label.text}
              className="brk-tag pointer-events-none absolute whitespace-nowrap text-[10px] leading-3 text-text-3"
              style={{ left: label.x, top: label.y }}
            >
              {label.text}
            </span>
          ))}

        {model.nodes.map((view) => (
          <NodeMarker key={view.id} view={view} onSelect={ui.setSelectedNodeId} />
        ))}

        {model.nodes.map((view) => (view.tag ? <NodeTag key={view.id} view={view} tag={view.tag} /> : null))}

        {model.reductionKpi && (
          <div
            data-component="ReductionKpi"
            data-state="preview"
            className="pointer-events-none absolute right-6 top-6 flex items-center gap-3.5 border border-rescue/45 bg-canvas/94 px-4 py-2.5"
          >
            <span className="brk-countdown text-[44px] leading-[48px] text-rescue">{model.reductionKpi}</span>
            <span className="brk-tag text-[12px] leading-4 text-text">
              Redukcja
              <br />
              kaskady
            </span>
          </div>
        )}

      </div>
      <span
        data-component="MapAttribution"
        data-state={geographic ? 'geographic' : 'schematic'}
        className="pointer-events-none absolute bottom-1.5 right-10 font-mono text-[10px] leading-3 text-text-3"
      >
        {geoBasemap?.attribution ?? WARSAW_ATTRIBUTION}
      </span>
    </div>
  )
}

function mapLabel(model: MapModel): string {
  if (model.state === 'scrubbed') return 'Podgląd przyszłości: mapa Warszawy'
  if (model.state === 'nominal') return 'Mapa Warszawy w normie'
  return 'Mapa Warszawy, strefa Praga-Północ'
}

function useSvgIds() {
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return {
    dots: `wm-${raw}-dots`,
    zone: `wm-${raw}-zone`,
    hatch: `wm-${raw}-hatch`,
    arrowAlert: `wm-${raw}-ah-o`,
    arrowRescue: `wm-${raw}-ah-c`,
  }
}

/** Imported topology: the real basemap, projected with the same fit as the node positions. */
function GeoBasemap({ basemap, nodes }: { readonly basemap: WarsawBasemap | null; readonly nodes: Parameters<typeof layoutFor>[0] }) {
  const path = useMemo(() => createWarsawProjection(PLATE_WIDTH, PLATE_HEIGHT, 'ALL', { nodes, padding: 64 }).path, [nodes])
  if (!basemap) return null
  return (
    <g data-component="MapPlate" data-state="geographic">
      {basemap.districts.map((f) => (
        <path key={f.properties.name} d={path(f) ?? ''} className="fill-none stroke-text-3" strokeWidth={1} strokeDasharray="4 4" opacity={0.55} />
      ))}
      {basemap.water.map((f) => (
        <path key={f.properties.name} d={path(f) ?? ''} fill="#3552e8" opacity={0.7} />
      ))}
      {basemap.bridges.map((f) => (
        <path key={f.properties.name} d={path(f) ?? ''} className="fill-map stroke-text-3" strokeWidth={1} opacity={0.6} />
      ))}
    </g>
  )
}
