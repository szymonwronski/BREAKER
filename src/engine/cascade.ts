/**
 * BREAKER — Deterministic AND/OR Lag-Time Cascade Simulator
 * Owner: Agent 1 (Engine)
 *
 * Pure synchronous forecast for the map, the critical queue and the 4 h scrubber. Fail minutes
 * come from the fail-time model shared with the BREAK CASCADE solver (`failModel.ts`), so a plan
 * the solver calls "saved" is exactly what the cyan counterfactual shows. This module adds the
 * presentation layer on top: field edge overrides, the Safety-First vs optimistic CRDT bounds,
 * the bottleneck resource and causal chain, scrubber states, zone scoping and the comms horizon.
 */

import type {
  AdministrativeInstance,
  CascadeSimulationInput,
  CascadeSimulationResult,
  DependencyRule,
  EdgeOverridePatch,
  InfrastructureNode,
  NodeCascadeForecast,
  OperationalStatus,
  ReconciledNodeState,
  ZoneId,
} from '../../contracts/index.ts';
import {
  INF,
  evaluateModel,
  finalFail,
  traceNode,
  type NodeTrace,
  type StateMap,
} from './failModel.ts';

/**
 * Applies `EdgeOverridePatch[]` non-destructively to produce an effective
 * dependency map keyed by `node.id`.
 *
 * - `ADD_BACKUP_EDGE`: appends `upstreamNodeId` (deduplicated) to the matching
 *   resource rule (updating `gate` and `provenance`), or creates a new rule
 *   with `localBufferMinutes: 0` if none exists for that resource.
 * - `SEVER_EDGE`: removes `upstreamNodeId` from matching resource rule(s);
 *   drops the rule if `inputNodeIds` becomes empty (modeling a field engineer
 *   correcting a non-existent OSM edge).
 */
function buildEffectiveDependencies(
  nodes: readonly InfrastructureNode[],
  edgeOverrides: readonly EdgeOverridePatch[] | undefined
): Map<string, readonly DependencyRule[]> {
  const depsByNode = new Map<string, readonly DependencyRule[]>();
  for (const node of nodes) {
    depsByNode.set(node.id, node.dependencies);
  }

  if (!edgeOverrides || edgeOverrides.length === 0) {
    return depsByNode;
  }

  const mutableByNode = new Map<string, DependencyRule[]>();
  for (const patch of edgeOverrides) {
    const existing = mutableByNode.get(patch.targetNodeId) ?? [
      ...(depsByNode.get(patch.targetNodeId) ?? []),
    ];

    if (patch.action === 'ADD_BACKUP_EDGE') {
      const ruleIdx = existing.findIndex((r) => r.resource === patch.resource);
      if (ruleIdx >= 0) {
        const prev = existing[ruleIdx]!;
        const nextInputs = prev.inputNodeIds.includes(patch.upstreamNodeId)
          ? prev.inputNodeIds
          : [...prev.inputNodeIds, patch.upstreamNodeId];
        existing[ruleIdx] = {
          ...prev,
          gate: patch.gate,
          inputNodeIds: nextInputs,
          provenance: patch.provenance,
        };
      } else {
        existing.push({
          ruleId: `override-${patch.targetNodeId}-${patch.resource}-${patch.upstreamNodeId}`,
          resource: patch.resource,
          gate: patch.gate,
          inputNodeIds: [patch.upstreamNodeId],
          localBufferMinutes: 0,
          provenance: patch.provenance,
        });
      }
    } else {
      // SEVER_EDGE
      const updated: DependencyRule[] = [];
      for (const rule of existing) {
        if (rule.resource !== patch.resource) {
          updated.push(rule);
          continue;
        }
        const filteredInputs = rule.inputNodeIds.filter(
          (id) => id !== patch.upstreamNodeId
        );
        if (filteredInputs.length > 0) {
          updated.push({
            ...rule,
            inputNodeIds: filteredInputs,
            provenance: patch.provenance,
          });
        }
        // If filteredInputs is empty, drop the rule per confirmed design decision.
      }
      mutableByNode.set(patch.targetNodeId, updated);
      depsByNode.set(patch.targetNodeId, updated);
      continue;
    }

    mutableByNode.set(patch.targetNodeId, existing);
    depsByNode.set(patch.targetNodeId, existing);
  }

  return depsByNode;
}

/** Safety-First bounds swapped for the optimistic ones on every disputed node. */
function optimisticStates(states: StateMap): StateMap {
  const out: Record<string, ReconciledNodeState> = {};
  for (const [id, state] of Object.entries(states)) {
    out[id] = state.dispute
      ? {
          ...state,
          effectiveStatus: state.dispute.optimisticStatus,
          overriddenBufferMinutes: state.dispute.optimisticBufferMinutes,
        }
      : state;
  }
  return out;
}

/**
 * Status at a scrubber minute from the node's outage profile: out from `outStart` until a late
 * asset restores it (`restoreAt`), then running on the asset until `after`. Before the outage the
 * node is on its own buffer from `degradesAt` (CRITICAL stays CRITICAL), otherwise as reported.
 */
function statusAtMinute(
  minute: number,
  reported: OperationalStatus,
  degradesAt: number,
  outStart: number,
  restoreAt: number,
  after: number
): OperationalStatus {
  if (minute >= outStart) {
    if (restoreAt === INF || minute < restoreAt) return 'DOWN';
    return minute >= after ? 'DOWN' : 'BACKUP';
  }
  if (minute >= degradesAt) return reported === 'CRITICAL' ? 'CRITICAL' : 'BACKUP';
  return reported === 'DOWN' ? 'BACKUP' : reported;
}

/** Root failure first: follows each node's triggering input (cycle-safe). */
function buildCausalChain(
  index: number,
  traces: readonly NodeTrace[],
  ids: readonly string[]
): readonly string[] {
  const chain: string[] = [];
  const visited = new Set<number>();
  let cursor: number | null = index;
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    chain.push(ids[cursor]!);
    cursor = traces[cursor]?.triggerInput ?? null;
  }
  return chain.reverse();
}

function withEdgeOverrides(
  instance: AdministrativeInstance,
  edgeOverrides: readonly EdgeOverridePatch[] | undefined
): AdministrativeInstance {
  if (!edgeOverrides || edgeOverrides.length === 0) return instance;
  const depsByNode = buildEffectiveDependencies(instance.nodes, edgeOverrides);
  return {
    ...instance,
    nodes: instance.nodes.map(
      (node): InfrastructureNode => ({ ...node, dependencies: depsByNode.get(node.id) ?? node.dependencies })
    ),
  };
}

export function simulateCascade(
  instance: AdministrativeInstance,
  input: CascadeSimulationInput
): CascadeSimulationResult {
  const startMs = performance.now();

  const horizonMinutes = Math.max(0, input.horizonMinutes);
  const evaluatedAtMinute = Math.max(0, input.evaluatedAtMinute);
  const zoneFilter = input.zoneFilter ?? 'ALL';
  const effective = withEdgeOverrides(instance, input.edgeOverrides);
  const placements = input.hypotheticalPlacements ?? [];

  const pess = evaluateModel(effective, input.reconciledStates, placements);
  const { model, placed, profiles } = pess;
  const ids = model.nodes.map((cn) => cn.node.id);
  const traces = model.nodes.map((_, index) => traceNode(model, index, placed[index]!, profiles, horizonMinutes));

  const hasAnyDispute = Object.values(input.reconciledStates).some((st) => st.dispute !== null);
  const opt = hasAnyDispute ? evaluateModel(effective, optimisticStates(input.reconciledStates), placements) : null;
  const baseline = placements.length > 0 ? evaluateModel(effective, input.reconciledStates, []) : null;

  const nodeForecasts: Record<string, NodeCascadeForecast> = {};
  const urgencyQueue: NodeCascadeForecast[] = [];
  let totalPeopleAtRisk = 0;
  let criticalFacilitiesAtRisk = 0;
  let commsBlackoutHorizonMinute: number | null = null;
  let commsBlackoutZone: ZoneId | null = null;
  const inHorizon = (minute: number): number | null => (minute <= horizonMinutes ? minute : null);

  model.nodes.forEach((cn, index) => {
    const node = cn.node;
    const reconciled = input.reconciledStates[node.id];
    const trace = traces[index]!;
    const failsAtMinute = inHorizon(finalFail(profiles, index, horizonMinutes));
    const degradesAtMinute = inHorizon(trace.degradesAt);

    let optimisticFailsAtMinute: number | null = null;
    if (opt !== null) {
      const optFail = inHorizon(finalFail(opt.profiles, index, horizonMinutes));
      if (reconciled?.dispute != null || optFail !== failsAtMinute) optimisticFailsAtMinute = optFail;
    }

    let rescuedByIntervention = false;
    if (baseline !== null) {
      const baseFail = finalFail(baseline.profiles, index, horizonMinutes);
      rescuedByIntervention = baseFail <= horizonMinutes && (failsAtMinute === null || failsAtMinute > baseFail);
    }

    const reported = reconciled?.effectiveStatus ?? node.defaultStatus;
    const statusAt = (minute: number): OperationalStatus =>
      statusAtMinute(
        minute,
        reported,
        trace.degradesAt,
        profiles.outStart[index]!,
        profiles.restoreAt[index]!,
        profiles.after[index]!
      );

    const forecast: NodeCascadeForecast = {
      nodeId: node.id,
      statusAtZero: statusAt(0),
      statusAtScrubber: statusAt(evaluatedAtMinute),
      degradesAtMinute,
      failsAtMinute,
      optimisticFailsAtMinute,
      bottleneckResource: failsAtMinute !== null ? trace.bottleneck : null,
      causalChain: failsAtMinute !== null ? buildCausalChain(index, traces, ids) : [],
      hasUnresolvedConflict: reconciled?.dispute != null,
      rescuedByIntervention,
    };
    nodeForecasts[node.id] = forecast;

    const inScope = zoneFilter === 'ALL' || node.zone === zoneFilter;
    if (inScope && failsAtMinute !== null) {
      urgencyQueue.push(forecast);
      totalPeopleAtRisk += node.peopleAffected;
      if (node.type === 'MEDICAL' || node.type === 'SHELTER') criticalFacilitiesAtRisk += 1;
      if (
        node.type === 'TELECOM_LTE' &&
        (commsBlackoutHorizonMinute === null || failsAtMinute < commsBlackoutHorizonMinute)
      ) {
        commsBlackoutHorizonMinute = failsAtMinute;
        commsBlackoutZone = node.zone;
      }
    }
  });

  const weightById = new Map(model.nodes.map((cn) => [cn.node.id, cn.node.criticalityWeight]));
  urgencyQueue.sort((a, b) => {
    const failDiff = (a.failsAtMinute ?? INF) - (b.failsAtMinute ?? INF);
    if (failDiff !== 0) return failDiff;
    const critDiff = (weightById.get(b.nodeId) ?? 0) - (weightById.get(a.nodeId) ?? 0);
    if (critDiff !== 0) return critDiff;
    return a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0;
  });

  return {
    horizonMinutes,
    evaluatedAtMinute,
    commsBlackoutHorizonMinute,
    commsBlackoutZone,
    nodeForecasts,
    urgencyQueue,
    totalPeopleAtRisk,
    criticalFacilitiesAtRisk,
    computeTimeMs: performance.now() - startMs,
  };
}
