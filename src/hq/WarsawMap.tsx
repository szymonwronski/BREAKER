/**
 * BREAKER — /hq tactical map (T11 + UX interactive pan/zoom polish).
 *
 * Interactive pan/zoom/pinch/wheel stage around the 980×796 Warsaw plate with zone camera framing,
 * hover tooltips + connected edge illumination on all 22 nodes, canvas deselect, and tactical HUD.
 * Everything comes from `useBreakerSync()` and `useUiStore()`; the view model is `buildMapModel`.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { ZoneId } from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { cx } from '../ui/index.ts'
import type { WarsawBasemap } from './geoProjection.ts'
import { createWarsawProjection } from './geoProjection.ts'
import { NodeMarker } from './NodeMarker.tsx'
import { layoutFor } from './map/layout.ts'
import {
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  buildMapModel,
  clampMapZoom,
  computeZoneCamera,
  extraConnectedHoverEdges,
  type EdgeState,
  type MapCamera,
  type MapModel,
  type NodeView,
} from './map/mapModel.ts'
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
const DRAG_THRESHOLD_PX = 5
const ZOOM_STEP_FACTOR = 1.25
const DBLCLICK_ZOOM_FACTOR = 1.35

const EDGE_CLASS: Record<EdgeState, string> = {
  dormant: 'stroke-text-2',
  active: 'stroke-alert',
  downstream: 'stroke-alert',
  severed: 'stroke-alert',
  rescue: 'stroke-rescue',
}

const EDGE_FLOW_CLASS: Partial<Record<EdgeState, string>> = {
  active: 'brk-edge-flow-alert',
  downstream: 'brk-edge-flow-downstream',
  rescue: 'brk-edge-flow-rescue',
}

function edgeStyle(state: EdgeState, scrubbed: boolean, highlighted: boolean) {
  if (highlighted) {
    switch (state) {
      case 'dormant':
        return { strokeWidth: 2, opacity: 0.95 }
      case 'severed':
        return { strokeWidth: 2.5, opacity: 0.85, strokeDasharray: '3 4' }
      case 'rescue':
        return { strokeWidth: 3, opacity: 1, strokeDasharray: '6 4' }
      default:
        return { strokeWidth: 3, opacity: 1 }
    }
  }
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

interface DragState {
  pointerId: number
  startX: number
  startY: number
  panX: number
  panY: number
  moved: boolean
}

interface PinchState {
  startDist: number
  startScale: number
  startX: number
  startY: number
  midX: number
  midY: number
}

function NodeHoverTooltip({ view }: { readonly view: NodeView }) {
  const { placement, node, name, statusSummary, state } = view
  const flipLeft = placement.x > PLATE_WIDTH - 250
  const flipUp = placement.y > PLATE_HEIGHT - 120
  const code = `#${String(node.numericId).padStart(3, '0')}`

  const statusTone =
    state === 'down' || state === 'buffer'
      ? 'text-alert'
      : state === 'rescued'
        ? 'text-rescue'
        : 'text-text-2'

  return (
    <div
      role="tooltip"
      data-component="NodeHoverTooltip"
      data-node-id={view.id}
      data-state={state}
      className="pointer-events-none absolute z-30 flex min-w-[200px] max-w-[260px] flex-col gap-1 border border-text bg-canvas/95 px-2.5 py-2 text-left"
      style={{
        left: flipLeft ? undefined : placement.x + 24,
        right: flipLeft ? PLATE_WIDTH - placement.x + 24 : undefined,
        top: flipUp ? undefined : Math.max(8, placement.y - 24),
        bottom: flipUp ? Math.max(8, PLATE_HEIGHT - placement.y - 16) : undefined,
      }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[13px] leading-4 font-medium text-text">{name}</span>
        <span className="brk-mono flex-none text-[11px] leading-3.5 text-text-3">{code}</span>
      </div>
      <span className={cx('brk-tag text-[11px] leading-3.5 font-medium', statusTone)}>{statusSummary}</span>
      <span className="brk-mono text-[10px] leading-3 text-text-3">Kliknij: inspektor węzła</span>
    </div>
  )
}

export function WarsawMap({ basemap }: WarsawMapProps) {
  const sync = useBreakerSync()
  const ui = useUiStore(
    useShallow((s) => ({
      scrubberMinute: s.scrubberMinute,
      isHoveringIntervention: s.isHoveringIntervention,
      isPlanOpen: s.isPlanOpen,
      selectedNodeId: s.selectedNodeId,
      selectedZone: s.selectedZone,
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
        isPlanOpen: ui.isPlanOpen,
        selectedNodeId: ui.selectedNodeId,
        selectedZone: ui.selectedZone,
        layout,
      }),
    [sync, ui.scrubberMinute, ui.isHoveringIntervention, ui.isPlanOpen, ui.selectedNodeId, ui.selectedZone, layout],
  )

  // Remember the last computed reduction KPI so it stays visible while `isPlanOpen` is open post-dispatch.
  const lastReductionKpiRef = useRef<string | null>(null)
  if (model.reductionKpi !== null) {
    lastReductionKpiRef.current = model.reductionKpi
  } else if (sync.dispatchedPlacements.length === 0 && sync.optimalPlan.placements.length === 0) {
    lastReductionKpiRef.current = null
  }
  const dispatchedWithOpenPlan = ui.isPlanOpen && sync.dispatchedPlacements.length > 0
  const displayedKpi = model.reductionKpi ?? (dispatchedWithOpenPlan ? lastReductionKpiRef.current : null)
  const kpiState = model.reductionKpi !== null ? 'preview' : 'dispatched'

  const stageRef = useRef<HTMLDivElement>(null)
  const [camera, setCamera] = useState<MapCamera>({ x: 0, y: 0, scale: 1 })
  const [animateCamera, setAnimateCamera] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)

  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const dragRef = useRef<DragState | null>(null)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<PinchState | null>(null)
  const suppressClickUntilRef = useRef(0)

  const fitCameraToZone = useCallback(
    (zone: ZoneId | 'ALL', animate: boolean) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const next = computeZoneCamera(zone, layout, nodes, rect?.width ?? 0, rect?.height ?? 0)
      setAnimateCamera(animate)
      setCamera(next)
    },
    [layout, nodes],
  )

  // Frame the active zone whenever `selectedZone` or layout changes.
  const hasFramedRef = useRef(false)
  useEffect(() => {
    fitCameraToZone(ui.selectedZone, hasFramedRef.current)
    hasFramedRef.current = true
  }, [ui.selectedZone, fitCameraToZone])

  const zoomAtPoint = useCallback((factor: number, clientX: number | null, clientY: number | null, animate: boolean) => {
    const prev = cameraRef.current
    const nextScale = clampMapZoom(prev.scale * factor)
    if (Math.abs(nextScale - prev.scale) < 1e-4) return

    let nextX = prev.x
    let nextY = prev.y
    const rect = stageRef.current?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0 && clientX !== null && clientY !== null) {
      const relX = clientX - rect.left - rect.width / 2
      const relY = clientY - rect.top - rect.height / 2
      const ratio = nextScale / prev.scale
      nextX = relX - (relX - prev.x) * ratio
      nextY = relY - (relY - prev.y) * ratio
    } else {
      const ratio = nextScale / prev.scale
      nextX = prev.x * ratio
      nextY = prev.y * ratio
    }

    setAnimateCamera(animate)
    setCamera({ x: nextX, y: nextY, scale: nextScale })
  }, [])

  // Native non-passive wheel listener so zooming over the map never scrolls the page.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const factor = Math.exp(-event.deltaY * 0.0015)
      zoomAtPoint(factor, event.clientX, event.clientY, false)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAtPoint])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-map-hud]')) return

    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (pointersRef.current.size === 2) {
      const [p1, p2] = [...pointersRef.current.values()]
      if (p1 && p2) {
        dragRef.current = null
        setIsDragging(false)
        pinchRef.current = {
          startDist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
          startScale: cameraRef.current.scale,
          startX: cameraRef.current.x,
          startY: cameraRef.current.y,
          midX: (p1.x + p2.x) / 2,
          midY: (p1.y + p2.y) / 2,
        }
      }
      return
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX: cameraRef.current.x,
      panY: cameraRef.current.y,
      moved: false,
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    }

    if (pinchRef.current && pointersRef.current.size === 2) {
      const [p1, p2] = [...pointersRef.current.values()]
      if (p1 && p2) {
        const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y))
        const pinch = pinchRef.current
        const nextScale = clampMapZoom(pinch.startScale * (dist / pinch.startDist))
        const midX = (p1.x + p2.x) / 2
        const midY = (p1.y + p2.y) / 2
        setAnimateCamera(false)
        setCamera({
          scale: nextScale,
          x: pinch.startX + (midX - pinch.midX),
          y: pinch.startY + (midY - pinch.midY),
        })
      }
      return
    }

    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY

    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) return
      drag.moved = true
      setIsDragging(true)
      setAnimateCamera(false)
      event.currentTarget.setPointerCapture?.(event.pointerId)
    }

    setCamera({
      scale: cameraRef.current.scale,
      x: drag.panX + dx,
      y: drag.panY + dy,
    })
  }

  const endPointer = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size < 2) {
      pinchRef.current = null
    }
    const drag = dragRef.current
    if (drag && drag.pointerId === event.pointerId) {
      if (drag.moved) {
        suppressClickUntilRef.current = performance.now() + 80
      }
      dragRef.current = null
      setIsDragging(false)
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      }
    }
  }

  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) return
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-component="NodeMarker"], [data-map-hud]')) return
    if (ui.selectedNodeId !== null) {
      ui.setSelectedNodeId(null)
    }
  }

  const onStageDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-component="NodeMarker"], [data-map-hud]')) return
    if (cameraRef.current.scale >= MAX_MAP_ZOOM - 0.15) {
      fitCameraToZone(ui.selectedZone, true)
    } else {
      zoomAtPoint(DBLCLICK_ZOOM_FACTOR, event.clientX, event.clientY, true)
    }
  }

  const hoveredView = useMemo(
    () => (hoveredNodeId ? (model.nodes.find((v) => v.id === hoveredNodeId) ?? null) : null),
    [hoveredNodeId, model.nodes],
  )
  const extraHoverEdges = useMemo(
    () => (hoveredNodeId ? extraConnectedHoverEdges(hoveredNodeId, model, nodes) : []),
    [hoveredNodeId, model, nodes],
  )

  const geographic = layout.kind === 'geographic'
  const loaded = useWarsawBasemap(geographic && basemap === undefined)
  const geoBasemap = geographic ? (basemap ?? loaded) : null
  const ids = useSvgIds()
  const zoomPercent = `${Math.round(camera.scale * 100)}%`

  const hudBtn =
    'brk-mono inline-flex h-7 cursor-pointer items-center justify-center border border-line-2 bg-canvas/92 px-2 text-[11px] leading-3.5 text-text hover:border-text disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div
      ref={stageRef}
      data-component="WarsawMap"
      data-state={model.state}
      data-layout={layout.kind}
      data-zoom={camera.scale.toFixed(2)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onClick={onStageClick}
      onDoubleClick={onStageDoubleClick}
      className={cx(
        'brk-map-ground relative h-full min-h-[360px] w-full flex-auto touch-none overflow-hidden text-text select-none lg:min-h-0',
        isDragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
    >
      <div
        data-component="MapTransformLayer"
        className="absolute left-1/2 top-1/2"
        style={{
          width: PLATE_WIDTH,
          height: PLATE_HEIGHT,
          marginLeft: -PLATE_WIDTH / 2,
          marginTop: -PLATE_HEIGHT / 2,
          transformOrigin: 'center center',
          transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`,
          transition: animateCamera ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
        }}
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
              className="brk-radar-pulse"
              opacity={model.haloOpacity}
            />
          ))}

          {model.edges.map((edge) => {
            const highlighted = hoveredNodeId !== null && (edge.from === hoveredNodeId || edge.to === hoveredNodeId)
            return (
              <g
                key={edge.key}
                data-component="DependencyEdge"
                data-state={edge.state}
                data-from={edge.from}
                data-to={edge.to}
                data-highlighted={highlighted ? 'true' : undefined}
              >
                <path
                  d={edge.d}
                  className={cx(
                    'fill-none',
                    highlighted && edge.state === 'dormant' ? 'stroke-text' : EDGE_CLASS[edge.state],
                    EDGE_FLOW_CLASS[edge.state],
                  )}
                  style={edgeStyle(edge.state, model.state === 'scrubbed', highlighted)}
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
            )
          })}

          {extraHoverEdges.map((edge) => (
            <path
              key={`hover-${edge.key}`}
              data-component="HoverDependencyEdge"
              data-from={edge.from}
              data-to={edge.to}
              d={edge.d}
              className="fill-none stroke-text"
              strokeWidth={1.75}
              strokeDasharray="4 3"
              opacity={0.85}
            />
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
          <NodeMarker
            key={view.id}
            view={view}
            hovered={hoveredNodeId === view.id}
            onHover={setHoveredNodeId}
            onSelect={(id) => {
              if (performance.now() < suppressClickUntilRef.current) return
              ui.setSelectedNodeId(id)
            }}
          />
        ))}

        {model.nodes.map((view) => (view.tag ? <NodeTag key={view.id} view={view} tag={view.tag} /> : null))}

        {hoveredView && <NodeHoverTooltip view={hoveredView} />}
      </div>

      {displayedKpi && (
        <div
          data-component="ReductionKpi"
          data-state={kpiState}
          className="pointer-events-none absolute top-4 right-5 z-20 flex items-center gap-3.5 border border-rescue/45 bg-canvas/94 px-4 py-2.5"
        >
          <span className="brk-countdown text-[40px] leading-[44px] text-rescue">{displayedKpi}</span>
          <span className="flex flex-col gap-0.5">
            <span className="brk-tag text-[12px] leading-4 text-text">
              Redukcja
              <br />
              kaskady
            </span>
            {kpiState === 'dispatched' && (
              <span className="brk-tag text-[10px] leading-3 text-rescue">Zadysponowano</span>
            )}
          </span>
        </div>
      )}

      <div
        data-component="MapZoomControls"
        data-map-hud=""
        className="absolute bottom-3 left-3 z-20 flex items-center gap-1"
      >
        <button
          type="button"
          aria-label="Powiększ mapę"
          data-component="MapZoomIn"
          disabled={camera.scale >= MAX_MAP_ZOOM - 0.01}
          onClick={() => zoomAtPoint(ZOOM_STEP_FACTOR, null, null, true)}
          className={cx(hudBtn, 'w-7 px-0')}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Pomniejsz mapę"
          data-component="MapZoomOut"
          disabled={camera.scale <= MIN_MAP_ZOOM + 0.01}
          onClick={() => zoomAtPoint(1 / ZOOM_STEP_FACTOR, null, null, true)}
          className={cx(hudBtn, 'w-7 px-0')}
        >
          −
        </button>
        <button
          type="button"
          aria-label="Dopasuj widok mapy"
          data-component="MapZoomFit"
          onClick={() => fitCameraToZone(ui.selectedZone, true)}
          className={cx(hudBtn, 'gap-1 px-2')}
        >
          <span aria-hidden="true">⌖</span>
          FIT
        </button>
        <span
          data-component="MapZoomReadout"
          className="brk-mono inline-flex h-7 items-center border border-line-2 bg-canvas/92 px-2 text-[11px] leading-3.5 text-text-2"
        >
          {zoomPercent}
        </span>
      </div>

      <span
        data-component="MapAttribution"
        data-state={geographic ? 'geographic' : 'schematic'}
        className="pointer-events-none absolute bottom-1.5 right-4 z-10 font-mono text-[10px] leading-3 text-text-3"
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
