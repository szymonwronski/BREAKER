import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_EMERGENCY_ASSETS,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  WARSAW_MCZK_INSTANCE,
} from '../../../contracts/index.ts';
import type {
  AdministrativeInstance,
  InterventionPlacement,
  OperationalStatus,
  ReconciledNodeState,
} from '../../../contracts/index.ts';
import { simulateCascade } from '../cascade.ts';

function makeReconciledState(
  nodeId: string,
  nodeNumericId: number,
  effectiveStatus: OperationalStatus,
  overriddenBufferMinutes: number | null = null,
  dispute: ReconciledNodeState['dispute'] = null
): ReconciledNodeState {
  return {
    nodeId,
    nodeNumericId,
    effectiveStatus,
    overriddenBufferMinutes,
    activeRequests: [],
    dispatchedAssetIds: [],
    latestHeadHash: 0,
    dispute,
  };
}

function makePlacement(
  assetIndex: number,
  targetNodeId: string,
  targetNodeName: string,
  overrides?: Partial<InterventionPlacement>
): InterventionPlacement {
  const asset = DEFAULT_EMERGENCY_ASSETS[assetIndex]!;
  return {
    assetId: asset.id,
    assetName: asset.name,
    targetNodeId,
    targetNodeName,
    providesResource: asset.providesResource,
    addedBufferMinutes: asset.addedBufferMinutes,
    etaMinutes: asset.etaMinutes,
    arrivalMarginMinutes: 0,
    ...overrides,
  };
}

describe('simulateCascade — Nominal Baseline', () => {
  test('all 22 Warsaw nodes stay UP with zero risk when no faults exist', () => {
    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: {},
    });

    expect(Object.keys(res.nodeForecasts)).toHaveLength(22);
    expect(res.urgencyQueue).toHaveLength(0);
    expect(res.totalPeopleAtRisk).toBe(0);
    expect(res.criticalFacilitiesAtRisk).toBe(0);
    expect(res.commsBlackoutHorizonMinute).toBeNull();
    expect(res.commsBlackoutZone).toBeNull();
    expect(res.computeTimeMs).toBeLessThan(20);

    for (const forecast of Object.values(res.nodeForecasts)) {
      expect(forecast.statusAtZero).toBe('UP');
      expect(forecast.statusAtScrubber).toBe('UP');
      expect(forecast.degradesAtMinute).toBeNull();
      expect(forecast.failsAtMinute).toBeNull();
      expect(forecast.optimisticFailsAtMinute).toBeNull();
      expect(forecast.bottleneckResource).toBeNull();
      expect(forecast.causalChain).toEqual([]);
      expect(forecast.hasUnresolvedConflict).toBe(false);
      expect(forecast.rescuedByIntervention).toBe(false);
    }
  });
});

describe('simulateCascade — AC-02 Warsaw GPZ Praga Cascade', () => {
  const gpzDownStates: Record<string, ReconciledNodeState> = {
    'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
  };

  test('computes exact failure timers, bottlenecks, causal chains, and Comms Blackout Horizon', () => {
    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: gpzDownStates,
    });

    // Root failure
    const gpz = res.nodeForecasts['gpz-praga-polnoc']!;
    expect(gpz.statusAtZero).toBe('DOWN');
    expect(gpz.failsAtMinute).toBe(0);
    expect(gpz.causalChain).toEqual(['gpz-praga-polnoc']);

    // T+18m: Pompownia Strefowa Praga (POWER UPS 18m)
    const pump = res.nodeForecasts['pompownia-praga']!;
    expect(pump.degradesAtMinute).toBe(0);
    expect(pump.failsAtMinute).toBe(18);
    expect(pump.bottleneckResource).toBe('POWER');
    expect(pump.causalChain).toEqual(['gpz-praga-polnoc', 'pompownia-praga']);

    // T+55m: Hala OSiR Targówek (cross-district POWER feeder)
    const osir = res.nodeForecasts['schron-osir-targowek']!;
    expect(osir.degradesAtMinute).toBe(0);
    expect(osir.failsAtMinute).toBe(55);
    expect(osir.bottleneckResource).toBe('POWER');
    expect(osir.causalChain).toEqual(['gpz-praga-polnoc', 'schron-osir-targowek']);

    // T+65m: Szpital Praski (240m diesel saves POWER, dies of WATER 18 + 47 = 65m!)
    const hospital = res.nodeForecasts['szpital-praski-dializy']!;
    expect(hospital.degradesAtMinute).toBe(18);
    expect(hospital.failsAtMinute).toBe(65);
    expect(hospital.bottleneckResource).toBe('WATER');
    expect(hospital.causalChain).toEqual([
      'gpz-praga-polnoc',
      'pompownia-praga',
      'szpital-praski-dializy',
    ]);

    // T+82m: LTE Praga-Centralna -> Comms Blackout Horizon
    const lte = res.nodeForecasts['lte-praga-centralna']!;
    expect(lte.degradesAtMinute).toBe(0);
    expect(lte.failsAtMinute).toBe(82);
    expect(lte.bottleneckResource).toBe('POWER');
    expect(res.commsBlackoutHorizonMinute).toBe(82);
    expect(res.commsBlackoutZone).toBe('PRAGA_POLNOC');

    // Downstream water & heat cascade
    expect(res.nodeForecasts['przychodnia-jagiellonska']!.failsAtMinute).toBe(93);
    expect(res.nodeForecasts['przychodnia-jagiellonska']!.bottleneckResource).toBe('WATER');
    expect(res.nodeForecasts['schron-sp50-praga']!.failsAtMinute).toBe(108);
    expect(res.nodeForecasts['schron-sp50-praga']!.bottleneckResource).toBe('WATER');
    expect(res.nodeForecasts['szpital-kopernika']!.failsAtMinute).toBe(113);
    expect(res.nodeForecasts['szpital-kopernika']!.bottleneckResource).toBe('WATER');
    expect(res.nodeForecasts['wezel-cieplny-praga']!.failsAtMinute).toBe(130);
    expect(res.nodeForecasts['wezel-cieplny-praga']!.bottleneckResource).toBe('POWER');
    expect(res.nodeForecasts['agregat-szpital-praski']!.failsAtMinute).toBe(240);

    // Dual-fed OR gate survives because GPZ Żerań is still UP
    const pumpTargowek = res.nodeForecasts['pompownia-targowek']!;
    expect(pumpTargowek.failsAtMinute).toBeNull();
    expect(pumpTargowek.degradesAtMinute).toBeNull();
    expect(pumpTargowek.statusAtZero).toBe('UP');

    // Urgency queue is strictly non-decreasing by failsAtMinute
    expect(res.urgencyQueue.length).toBeGreaterThanOrEqual(9);
    for (let i = 1; i < res.urgencyQueue.length; i++) {
      expect(res.urgencyQueue[i]!.failsAtMinute!).toBeGreaterThanOrEqual(
        res.urgencyQueue[i - 1]!.failsAtMinute!
      );
    }

    // Critical facilities (MEDICAL + SHELTER): osir, szpital-praski, przychodnia, schron-sp50, szpital-kopernika
    expect(res.criticalFacilitiesAtRisk).toBe(5);
    expect(res.totalPeopleAtRisk).toBeGreaterThan(100_000);
    expect(res.computeTimeMs).toBeLessThan(5);
  });
});

describe('simulateCascade — AC-03 Timeline Scrubber (0..240m)', () => {
  const gpzDownStates: Record<string, ReconciledNodeState> = {
    'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
  };

  test('transitions nodes deterministically UP -> BACKUP -> DOWN as scrubber advances', () => {
    const at0 = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: gpzDownStates,
    });
    expect(at0.nodeForecasts['pompownia-praga']!.statusAtScrubber).toBe('BACKUP');
    expect(at0.nodeForecasts['szpital-praski-dializy']!.statusAtScrubber).toBe('UP');
    expect(at0.nodeForecasts['lte-praga-centralna']!.statusAtScrubber).toBe('BACKUP');

    const at18 = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 18,
      reconciledStates: gpzDownStates,
    });
    expect(at18.nodeForecasts['pompownia-praga']!.statusAtScrubber).toBe('DOWN');
    expect(at18.nodeForecasts['szpital-praski-dializy']!.statusAtScrubber).toBe('BACKUP');

    const at64 = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 64,
      reconciledStates: gpzDownStates,
    });
    expect(at64.nodeForecasts['szpital-praski-dializy']!.statusAtScrubber).toBe('BACKUP');

    const at65 = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 65,
      reconciledStates: gpzDownStates,
    });
    expect(at65.nodeForecasts['szpital-praski-dializy']!.statusAtScrubber).toBe('DOWN');
    expect(at65.nodeForecasts['lte-praga-centralna']!.statusAtScrubber).toBe('BACKUP');

    const at82 = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 82,
      reconciledStates: gpzDownStates,
    });
    expect(at82.nodeForecasts['lte-praga-centralna']!.statusAtScrubber).toBe('DOWN');
  });
});

describe('simulateCascade — AC-05 Safety-First Pessimistic vs Optimistic CRDT Conflict', () => {
  test('propagates pessimistic T+47m and optimistic T+87m to Szpital Praski while flagging only Pompownia as disputed', () => {
    const disputedStates: Record<string, ReconciledNodeState> = {
      'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
      'pompownia-praga': makeReconciledState('pompownia-praga', 2, 'DOWN', 0, {
        nodeId: 'pompownia-praga',
        nodeNumericId: 2,
        competingEvents: [
          DEMO_EVENT_2A_PUMP_OPTIMISTIC,
          DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
        ],
        pessimisticStatus: 'DOWN',
        pessimisticBufferMinutes: 0,
        optimisticStatus: 'BACKUP',
        optimisticBufferMinutes: 40,
        downstreamRiskDeltaMinutes: 40,
      }),
    };

    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: disputedStates,
    });

    const pump = res.nodeForecasts['pompownia-praga']!;
    expect(pump.hasUnresolvedConflict).toBe(true);
    expect(pump.failsAtMinute).toBe(0);
    expect(pump.optimisticFailsAtMinute).toBe(40);

    const hospital = res.nodeForecasts['szpital-praski-dializy']!;
    expect(hospital.hasUnresolvedConflict).toBe(false);
    expect(hospital.failsAtMinute).toBe(47);
    expect(hospital.optimisticFailsAtMinute).toBe(87);
    expect(hospital.bottleneckResource).toBe('WATER');

    // Unaffected branch does not show an optimistic delta
    const lte = res.nodeForecasts['lte-praga-centralna']!;
    expect(lte.hasUnresolvedConflict).toBe(false);
    expect(lte.failsAtMinute).toBe(82);
    expect(lte.optimisticFailsAtMinute).toBeNull();
  });
});

describe('simulateCascade — Hypothetical Interventions & ETA/Resource Guards', () => {
  test('placing Agregat #1 on Pompownia Praga (DOWN) + Agregat #2 on LTE Praga arrests cascade', () => {
    const states: Record<string, ReconciledNodeState> = {
      'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
      'pompownia-praga': makeReconciledState('pompownia-praga', 2, 'DOWN', 0),
    };

    const placements: InterventionPlacement[] = [
      makePlacement(0, 'pompownia-praga', 'Pompownia Strefowa MPWiK Praga'),
      makePlacement(1, 'lte-praga-centralna', 'Węzeł Bazowy LTE/TETRA Praga-Centralna'),
    ];

    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 240,
      reconciledStates: states,
      hypotheticalPlacements: placements,
    });

    expect(res.commsBlackoutHorizonMinute).toBeNull();
    expect(res.commsBlackoutZone).toBeNull();

    // Fully rescued past 240m horizon
    for (const rescuedId of [
      'pompownia-praga',
      'szpital-praski-dializy',
      'szpital-kopernika',
      'lte-praga-centralna',
    ]) {
      const f = res.nodeForecasts[rescuedId]!;
      expect(f.failsAtMinute).toBeNull();
      expect(f.rescuedByIntervention).toBe(true);
      expect(f.statusAtScrubber).not.toBe('DOWN');
    }

    // Water bottleneck eliminated on POZ Jagiellońska (75m WATER -> 95m POWER) and Schron SP 50 (90m WATER -> 120m POWER)
    const poz = res.nodeForecasts['przychodnia-jagiellonska']!;
    expect(poz.failsAtMinute).toBe(95);
    expect(poz.bottleneckResource).toBe('POWER');
    expect(poz.rescuedByIntervention).toBe(true);

    const sp50 = res.nodeForecasts['schron-sp50-praga']!;
    expect(sp50.failsAtMinute).toBe(120);
    expect(sp50.bottleneckResource).toBe('POWER');
    expect(sp50.rescuedByIntervention).toBe(true);

    // Unrescued GPZ and power-only shelter remain failing
    expect(res.nodeForecasts['gpz-praga-polnoc']!.failsAtMinute).toBe(0);
    expect(res.nodeForecasts['gpz-praga-polnoc']!.rescuedByIntervention).toBe(false);
    expect(res.nodeForecasts['schron-osir-targowek']!.failsAtMinute).toBe(55);
    expect(res.nodeForecasts['schron-osir-targowek']!.rescuedByIntervention).toBe(false);
  });

  test('rejects late ETA intervention on non-DOWN leaf node and respects resource matching', () => {
    const states: Record<string, ReconciledNodeState> = {
      'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
    };

    // Late water tanker (ETA 70m > 65m hospital failure) + wrong resource (WATER on POWER-only LTE)
    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: states,
      hypotheticalPlacements: [
        makePlacement(2, 'szpital-praski-dializy', 'Szpital Praski', {
          etaMinutes: 70,
        }),
        makePlacement(2, 'lte-praga-centralna', 'LTE Praga', {
          etaMinutes: 10,
        }),
      ],
    });

    expect(res.nodeForecasts['szpital-praski-dializy']!.failsAtMinute).toBe(65);
    expect(res.nodeForecasts['szpital-praski-dializy']!.rescuedByIntervention).toBe(false);
    expect(res.nodeForecasts['lte-praga-centralna']!.failsAtMinute).toBe(82);
    expect(res.nodeForecasts['lte-praga-centralna']!.rescuedByIntervention).toBe(false);
  });

  test('timely WATER tanker rescues Szpital Praski from water bottleneck', () => {
    const states: Record<string, ReconciledNodeState> = {
      'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
    };

    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: states,
      hypotheticalPlacements: [
        makePlacement(2, 'szpital-praski-dializy', 'Szpital Praski'),
      ],
    });

    expect(res.nodeForecasts['szpital-praski-dializy']!.failsAtMinute).toBeNull();
    expect(res.nodeForecasts['szpital-praski-dializy']!.rescuedByIntervention).toBe(true);
  });
});

describe('simulateCascade — Edge Overrides (ADD_BACKUP_EDGE & SEVER_EDGE)', () => {
  const gpzDownStates: Record<string, ReconciledNodeState> = {
    'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
  };

  test('ADD_BACKUP_EDGE adds an OR backup feed without mutating source topology', () => {
    const beforeInputs = [
      ...WARSAW_MCZK_INSTANCE.nodes.find((n) => n.id === 'lte-praga-centralna')!
        .dependencies[0]!.inputNodeIds,
    ];

    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: gpzDownStates,
      edgeOverrides: [
        {
          targetNodeId: 'lte-praga-centralna',
          upstreamNodeId: 'gpz-zeran',
          resource: 'POWER',
          gate: 'OR',
          action: 'ADD_BACKUP_EDGE',
          provenance: 'FIELD_VERIFIED',
        },
      ],
    });

    expect(res.nodeForecasts['lte-praga-centralna']!.failsAtMinute).toBeNull();
    expect(res.commsBlackoutHorizonMinute).toBeNull();

    // Verify original instance was not mutated
    const afterInputs =
      WARSAW_MCZK_INSTANCE.nodes.find((n) => n.id === 'lte-praga-centralna')!
        .dependencies[0]!.inputNodeIds;
    expect(afterInputs).toEqual(beforeInputs);
  });

  test('SEVER_EDGE removes edge from AND rule and drops rule if last input is removed', () => {
    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: gpzDownStates,
      edgeOverrides: [
        // Remove pompownia-praga from szpital-kopernika's AND water rule (stacja-filtrow remains UP)
        {
          targetNodeId: 'szpital-kopernika',
          upstreamNodeId: 'pompownia-praga',
          resource: 'WATER',
          gate: 'AND',
          action: 'SEVER_EDGE',
          provenance: 'FIELD_VERIFIED',
        },
        // Remove sole input gpz-praga-polnoc from wezel-cieplny-praga -> rule dropped
        {
          targetNodeId: 'wezel-cieplny-praga',
          upstreamNodeId: 'gpz-praga-polnoc',
          resource: 'POWER',
          gate: 'OR',
          action: 'SEVER_EDGE',
          provenance: 'FIELD_VERIFIED',
        },
      ],
    });

    expect(res.nodeForecasts['szpital-kopernika']!.failsAtMinute).toBeNull();
    expect(res.nodeForecasts['wezel-cieplny-praga']!.failsAtMinute).toBeNull();
  });
});

describe('simulateCascade — Zone Filtering', () => {
  test('propagates across all zones in nodeForecasts while scoping queue/totals/comms to zoneFilter', () => {
    const states: Record<string, ReconciledNodeState> = {
      'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
    };

    const pragaOnly = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      zoneFilter: 'PRAGA_POLNOC',
      reconciledStates: states,
    });

    // All 22 nodes remain in nodeForecasts (including cross-zone propagated failures)
    expect(Object.keys(pragaOnly.nodeForecasts)).toHaveLength(22);
    expect(pragaOnly.nodeForecasts['schron-osir-targowek']!.failsAtMinute).toBe(55);
    expect(pragaOnly.nodeForecasts['szpital-kopernika']!.failsAtMinute).toBe(113);

    // Queue excludes TARGOWEK and SRODMIESCIE nodes
    const queueIds = pragaOnly.urgencyQueue.map((f) => f.nodeId);
    expect(queueIds).not.toContain('schron-osir-targowek');
    expect(queueIds).not.toContain('szpital-kopernika');
    expect(queueIds).toContain('szpital-praski-dializy');
    expect(pragaOnly.criticalFacilitiesAtRisk).toBe(3); // szpital-praski, przychodnia, schron-sp50
    expect(pragaOnly.commsBlackoutHorizonMinute).toBe(82);
    expect(pragaOnly.commsBlackoutZone).toBe('PRAGA_POLNOC');

    // TARGOWEK filter: only schron-osir-targowek fails, LTE Targówek is safe
    const targowekOnly = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      zoneFilter: 'TARGOWEK',
      reconciledStates: states,
    });
    expect(targowekOnly.urgencyQueue.map((f) => f.nodeId)).toEqual([
      'schron-osir-targowek',
    ]);
    expect(targowekOnly.criticalFacilitiesAtRisk).toBe(1);
    expect(targowekOnly.totalPeopleAtRisk).toBe(900);
    expect(targowekOnly.commsBlackoutHorizonMinute).toBeNull();
    expect(targowekOnly.commsBlackoutZone).toBeNull();
  });
});

describe('simulateCascade — Robustness & Edge Cases', () => {
  test('terminates cleanly on cyclic dependency graphs', () => {
    const cyclicInstance: AdministrativeInstance = {
      ...WARSAW_MCZK_INSTANCE,
      nodes: [
        {
          ...WARSAW_MCZK_INSTANCE.nodes[0]!,
          id: 'node-a',
          numericId: 101,
          dependencies: [
            {
              ruleId: 'r-a',
              resource: 'POWER',
              gate: 'AND',
              inputNodeIds: ['node-b'],
              localBufferMinutes: 10,
              provenance: 'OSM_ZONAL_MODEL',
            },
          ],
        },
        {
          ...WARSAW_MCZK_INSTANCE.nodes[1]!,
          id: 'node-b',
          numericId: 102,
          dependencies: [
            {
              ruleId: 'r-b',
              resource: 'POWER',
              gate: 'AND',
              inputNodeIds: ['node-a'],
              localBufferMinutes: 15,
              provenance: 'OSM_ZONAL_MODEL',
            },
          ],
        },
      ],
    };

    const res = simulateCascade(cyclicInstance, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: {
        'node-a': makeReconciledState('node-a', 101, 'DOWN', 0),
      },
    });

    expect(res.nodeForecasts['node-a']!.failsAtMinute).toBe(0);
    expect(res.nodeForecasts['node-b']!.failsAtMinute).toBe(15);
    expect(res.nodeForecasts['node-b']!.causalChain).toEqual(['node-a', 'node-b']);
  });

  test('ignores overriddenBufferMinutes=0 when status is UP and handles direct BACKUP without upstream fault', () => {
    const res = simulateCascade(WARSAW_MCZK_INSTANCE, {
      horizonMinutes: 240,
      evaluatedAtMinute: 0,
      reconciledStates: {
        'gpz-praga-polnoc': makeReconciledState('gpz-praga-polnoc', 1, 'DOWN', 0),
        // Crew reported UP with bufferMinutes=0 — should NOT zero out 18m UPS
        'pompownia-praga': makeReconciledState('pompownia-praga', 2, 'UP', 0),
        // Standalone local BACKUP report on left-bank shelter whose upstreams are UP
        'schron-osir-polna': makeReconciledState('schron-osir-polna', 22, 'BACKUP', 30),
        // Unknown node ID in reconciledStates should not throw
        'non-existent-node': makeReconciledState('non-existent-node', 999, 'DOWN', 0),
      },
    });

    expect(res.nodeForecasts['pompownia-praga']!.failsAtMinute).toBe(18);
    expect(res.nodeForecasts['schron-osir-polna']!.failsAtMinute).toBe(30);
    expect(res.nodeForecasts['schron-osir-polna']!.degradesAtMinute).toBe(0);
    expect(res.nodeForecasts['schron-osir-polna']!.statusAtZero).toBe('BACKUP');
  });
});
