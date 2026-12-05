/**
 * BREAKER — Deterministic AND/OR Lag-Time Cascade Simulator
 * Owner: Agent 1 (Engine)
 *
 * Pure synchronous graph propagation engine with zero external runtime
 * dependencies. Evaluates top-level AND across per-resource DependencyRules
 * (each with OR/AND upstream gates and localBufferMinutes), supports
 * hypothetical asset placements, field edge overrides, and Safety-First
 * Pessimistic vs Optimistic CRDT conflict bounds.
 */

import type {
  AdministrativeInstance,
  CascadeSimulationInput,
  CascadeSimulationResult,
  DependencyRule,
  EdgeOverridePatch,
  InfrastructureNode,
  InterventionPlacement,
  NodeCascadeForecast,
  OperationalStatus,
  ReconciledNodeState,
  ResourceKind,
  ZoneId,
} from '../../contracts/index.ts';

const INF = Number.POSITIVE_INFINITY;

type EvaluationMode = 'PESSIMISTIC' | 'OPTIMISTIC';

interface NodeEvalState {
  failAt: number;
  degradesAt: number;
  bottleneckResource: ResourceKind | null;
  triggerParentId: string | null;
  effectiveStatus: OperationalStatus;
  restoredFromDown: boolean;
}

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

function indexPlacements(
  placements: readonly InterventionPlacement[] | undefined
): Map<string, readonly InterventionPlacement[]> {
  const map = new Map<string, InterventionPlacement[]>();
  if (!placements || placements.length === 0) {
    return map;
  }
  for (const p of placements) {
    const list = map.get(p.targetNodeId);
    if (list) {
      list.push(p);
    } else {
      map.set(p.targetNodeId, [p]);
    }
  }
  return map;
}

function resolveNodeInputState(
  node: InfrastructureNode,
  reconciled: ReconciledNodeState | undefined,
  mode: EvaluationMode
): { status: OperationalStatus; bufferOverride: number | null } {
  if (!reconciled) {
    return { status: node.defaultStatus, bufferOverride: null };
  }
  if (mode === 'OPTIMISTIC' && reconciled.dispute !== null) {
    const optStatus = reconciled.dispute.optimisticStatus;
    return {
      status: optStatus,
      bufferOverride:
        optStatus === 'UP' ? null : reconciled.dispute.optimisticBufferMinutes,
    };
  }
  const status = reconciled.effectiveStatus;
  return {
    status,
    // Guard: STATUS_REPORT with UP and bufferMinutes=0 must not zero out dependency buffers.
    bufferOverride: status === 'UP' ? null : reconciled.overriddenBufferMinutes,
  };
}

function getRestoringBoostForDownNode(
  node: InfrastructureNode,
  deps: readonly DependencyRule[],
  placements: readonly InterventionPlacement[] | undefined
): number | null {
  if (!placements || placements.length === 0) {
    return null;
  }
  const depResources = new Set<ResourceKind>(deps.map((d) => d.resource));
  let totalAdded = 0;
  let matched = false;
  for (const p of placements) {
    const canApply =
      depResources.has(p.providesResource) ||
      (p.providesResource === 'POWER' && node.canReceiveMobileGenerator) ||
      (p.providesResource === 'WATER' && node.canReceiveWaterTanker);
    if (canApply) {
      totalAdded += Math.max(0, p.addedBufferMinutes);
      matched = true;
    }
  }
  return matched ? totalAdded : null;
}

/**
 * Cyclic-safe fixed-point AND/OR lag-time evaluator.
 * Converges in <= graph depth iterations (bounded by `nodes.length`).
 */
function evaluateFailureGraph(
  nodes: readonly InfrastructureNode[],
  depsByNode: ReadonlyMap<string, readonly DependencyRule[]>,
  reconciledStates: Readonly<Record<string, ReconciledNodeState>>,
  placementsByNode: ReadonlyMap<string, readonly InterventionPlacement[]>,
  mode: EvaluationMode
): Map<string, NodeEvalState> {
  const evalMap = new Map<string, NodeEvalState>();

  // Step 1: Initialize direct/root node states
  for (const node of nodes) {
    const { status, bufferOverride } = resolveNodeInputState(
      node,
      reconciledStates[node.id],
      mode
    );
    const deps = depsByNode.get(node.id) ?? node.dependencies;
    const placements = placementsByNode.get(node.id);

    if (status === 'DOWN') {
      const restoringBoost = getRestoringBoostForDownNode(
        node,
        deps,
        placements
      );
      if (restoringBoost !== null) {
        evalMap.set(node.id, {
          failAt: restoringBoost,
          degradesAt: 0,
          bottleneckResource: null,
          triggerParentId: null,
          effectiveStatus: status,
          restoredFromDown: true,
        });
      } else {
        evalMap.set(node.id, {
          failAt: 0,
          degradesAt: 0,
          bottleneckResource: null,
          triggerParentId: null,
          effectiveStatus: status,
          restoredFromDown: false,
        });
      }
    } else if (
      (status === 'BACKUP' || status === 'CRITICAL') &&
      bufferOverride !== null
    ) {
      let localFail = Math.max(0, bufferOverride);
      if (placements) {
        for (const p of placements) {
          if (localFail >= p.etaMinutes) {
            localFail += Math.max(0, p.addedBufferMinutes);
          }
        }
      }
      evalMap.set(node.id, {
        failAt: localFail,
        degradesAt: 0,
        bottleneckResource: null,
        triggerParentId: null,
        effectiveStatus: status,
        restoredFromDown: false,
      });
    } else {
      evalMap.set(node.id, {
        failAt: INF,
        degradesAt: INF,
        bottleneckResource: null,
        triggerParentId: null,
        effectiveStatus: status,
        restoredFromDown: false,
      });
    }
  }

  // Step 2: Fixed-point relaxation across dependencies
  const maxPasses = Math.max(1, nodes.length);
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;

    for (const node of nodes) {
      const current = evalMap.get(node.id)!;
      const { status, bufferOverride } = resolveNodeInputState(
        node,
        reconciledStates[node.id],
        mode
      );

      // Unrestored DOWN nodes remain pinned at T=0
      if (status === 'DOWN' && !current.restoredFromDown) {
        continue;
      }

      const deps = depsByNode.get(node.id) ?? node.dependencies;
      if (deps.length === 0) {
        continue;
      }

      const placements = placementsByNode.get(node.id);

      let bestFail = INF;
      let earliestDegrade = INF;
      let bestResource: ResourceKind | null = null;
      let bestParentId: string | null = null;

      // Preserve direct local BACKUP/CRITICAL countdown if reported directly
      if (
        (status === 'BACKUP' || status === 'CRITICAL') &&
        bufferOverride !== null
      ) {
        let localFail = Math.max(0, bufferOverride);
        if (placements) {
          for (const p of placements) {
            if (localFail >= p.etaMinutes) {
              localFail += Math.max(0, p.addedBufferMinutes);
            }
          }
        }
        bestFail = localFail;
        earliestDegrade = 0;
      }

      for (const dep of deps) {
        if (dep.inputNodeIds.length === 0) {
          continue;
        }

        let upstreamFail: number;
        let triggerInputId: string | null = null;

        if (dep.gate === 'OR') {
          upstreamFail = -1;
          for (const inpId of dep.inputNodeIds) {
            const inpFail = evalMap.get(inpId)?.failAt ?? INF;
            if (inpFail > upstreamFail) {
              upstreamFail = inpFail;
              triggerInputId = inpId;
            }
          }
          if (upstreamFail < 0) {
            upstreamFail = INF;
          }
        } else {
          // AND gate
          upstreamFail = INF;
          for (const inpId of dep.inputNodeIds) {
            const inpFail = evalMap.get(inpId)?.failAt ?? INF;
            if (inpFail < upstreamFail) {
              upstreamFail = inpFail;
              triggerInputId = inpId;
            }
          }
        }

        if (upstreamFail < INF) {
          if (upstreamFail < earliestDegrade) {
            earliestDegrade = upstreamFail;
          }

          const baseBuffer =
            bufferOverride !== null ? bufferOverride : dep.localBufferMinutes;
          let clauseFail = upstreamFail + Math.max(0, baseBuffer);

          if (placements) {
            for (const p of placements) {
              if (p.providesResource !== dep.resource) {
                continue;
              }
              if (clauseFail >= p.etaMinutes || status === 'DOWN') {
                clauseFail += Math.max(0, p.addedBufferMinutes);
              }
            }
          }

          if (clauseFail < bestFail) {
            bestFail = clauseFail;
            bestResource = dep.resource;
            bestParentId = triggerInputId;
          }
        }
      }

      if (
        bestFail !== current.failAt ||
        earliestDegrade !== current.degradesAt ||
        bestResource !== current.bottleneckResource ||
        bestParentId !== current.triggerParentId
      ) {
        current.failAt = bestFail;
        current.degradesAt = earliestDegrade;
        current.bottleneckResource = bestResource;
        current.triggerParentId = bestParentId;
        changed = true;
      }
    }

    if (!changed) {
      break;
    }
  }

  return evalMap;
}

function buildCausalChain(
  nodeId: string,
  evalMap: ReadonlyMap<string, NodeEvalState>
): readonly string[] {
  const chain: string[] = [];
  const visited = new Set<string>();
  let cursor: string | null = nodeId;

  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    chain.push(cursor);
    cursor = evalMap.get(cursor)?.triggerParentId ?? null;
  }

  chain.reverse();
  return chain;
}

function computeStatusAtMinute(
  minute: number,
  effectiveStatus: OperationalStatus,
  degradesAt: number | null,
  failsAt: number | null,
  restoredFromDown: boolean
): OperationalStatus {
  if (failsAt !== null && minute >= failsAt) {
    return 'DOWN';
  }
  if (degradesAt !== null && minute >= degradesAt) {
    return effectiveStatus === 'CRITICAL' ? 'CRITICAL' : 'BACKUP';
  }
  if (restoredFromDown) {
    return 'BACKUP';
  }
  return effectiveStatus;
}

export function simulateCascade(
  instance: AdministrativeInstance,
  input: CascadeSimulationInput
): CascadeSimulationResult {
  const startMs = performance.now();

  const horizonMinutes = Math.max(0, input.horizonMinutes);
  const evaluatedAtMinute = Math.max(0, input.evaluatedAtMinute);
  const zoneFilter = input.zoneFilter ?? 'ALL';

  const depsByNode = buildEffectiveDependencies(
    instance.nodes,
    input.edgeOverrides
  );
  const placementsByNode = indexPlacements(input.hypotheticalPlacements);

  const pessEval = evaluateFailureGraph(
    instance.nodes,
    depsByNode,
    input.reconciledStates,
    placementsByNode,
    'PESSIMISTIC'
  );

  const hasAnyDispute = Object.values(input.reconciledStates).some(
    (st) => st.dispute !== null
  );
  const optEval = hasAnyDispute
    ? evaluateFailureGraph(
        instance.nodes,
        depsByNode,
        input.reconciledStates,
        placementsByNode,
        'OPTIMISTIC'
      )
    : null;

  const hasPlacements =
    input.hypotheticalPlacements !== undefined &&
    input.hypotheticalPlacements.length > 0;
  const baselineEval = hasPlacements
    ? evaluateFailureGraph(
        instance.nodes,
        depsByNode,
        input.reconciledStates,
        new Map(),
        'PESSIMISTIC'
      )
    : null;

  const nodeById = new Map<string, InfrastructureNode>(
    instance.nodes.map((n) => [n.id, n])
  );

  const nodeForecasts: Record<string, NodeCascadeForecast> = {};
  const urgencyQueue: NodeCascadeForecast[] = [];
  let totalPeopleAtRisk = 0;
  let criticalFacilitiesAtRisk = 0;
  let commsBlackoutHorizonMinute: number | null = null;
  let commsBlackoutZone: ZoneId | null = null;

  for (const node of instance.nodes) {
    const state = pessEval.get(node.id)!;
    const reconciled = input.reconciledStates[node.id];

    const failsAtMinute =
      state.failAt <= horizonMinutes ? state.failAt : null;
    const degradesAtMinute =
      state.degradesAt <= horizonMinutes ? state.degradesAt : null;

    let optimisticFailsAtMinute: number | null = null;
    if (optEval !== null) {
      const optState = optEval.get(node.id)!;
      const optFailInHorizon =
        optState.failAt <= horizonMinutes ? optState.failAt : null;
      const isDirectlyDisputed = reconciled?.dispute != null;
      if (isDirectlyDisputed || optFailInHorizon !== failsAtMinute) {
        optimisticFailsAtMinute = optFailInHorizon;
      }
    }

    let rescuedByIntervention = false;
    if (baselineEval !== null) {
      const baseState = baselineEval.get(node.id)!;
      const baseFailed = baseState.failAt <= horizonMinutes;
      if (
        baseFailed &&
        (failsAtMinute === null || failsAtMinute > baseState.failAt)
      ) {
        rescuedByIntervention = true;
      }
    }

    const statusAtZero = computeStatusAtMinute(
      0,
      state.effectiveStatus,
      degradesAtMinute,
      failsAtMinute,
      state.restoredFromDown
    );
    const statusAtScrubber = computeStatusAtMinute(
      evaluatedAtMinute,
      state.effectiveStatus,
      degradesAtMinute,
      failsAtMinute,
      state.restoredFromDown
    );

    const forecast: NodeCascadeForecast = {
      nodeId: node.id,
      statusAtZero,
      statusAtScrubber,
      degradesAtMinute,
      failsAtMinute,
      optimisticFailsAtMinute,
      bottleneckResource:
        failsAtMinute !== null ? state.bottleneckResource : null,
      causalChain:
        failsAtMinute !== null ? buildCausalChain(node.id, pessEval) : [],
      hasUnresolvedConflict: reconciled?.dispute != null,
      rescuedByIntervention,
    };

    nodeForecasts[node.id] = forecast;

    const inScope = zoneFilter === 'ALL' || node.zone === zoneFilter;
    if (inScope && failsAtMinute !== null) {
      urgencyQueue.push(forecast);
      totalPeopleAtRisk += node.peopleAffected;
      if (node.type === 'MEDICAL' || node.type === 'SHELTER') {
        criticalFacilitiesAtRisk += 1;
      }
      if (
        node.type === 'TELECOM_LTE' &&
        (commsBlackoutHorizonMinute === null ||
          failsAtMinute < commsBlackoutHorizonMinute)
      ) {
        commsBlackoutHorizonMinute = failsAtMinute;
        commsBlackoutZone = node.zone;
      }
    }
  }

  urgencyQueue.sort((a, b) => {
    const failDiff = (a.failsAtMinute ?? INF) - (b.failsAtMinute ?? INF);
    if (failDiff !== 0) return failDiff;
    const critA = nodeById.get(a.nodeId)?.criticalityWeight ?? 0;
    const critB = nodeById.get(b.nodeId)?.criticalityWeight ?? 0;
    if (critB !== critA) return critB - critA;
    return a.nodeId.localeCompare(b.nodeId);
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
