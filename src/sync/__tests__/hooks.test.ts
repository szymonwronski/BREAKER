import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { createElement } from 'react';
import {
  DEFAULT_EMERGENCY_ASSETS,
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  WARSAW_MCZK_INSTANCE,
  type AdministrativeInstance,
} from '../../../contracts/index.ts';
import { createFieldEvent, encodeDispatchMeta } from '../crdt.ts';
import { BreakerDexieDb, appendEvents } from '../db.ts';
import { encodeOutboxQrPayload } from '../qr.ts';
import { createSyncTransport } from '../transport.ts';

// DOM globals must be registered before React / Testing Library load (AGENTS.md §8).
GlobalRegistrator.register({ url: 'http://localhost/' });
const rtl = await import('@testing-library/react');
const { useUiStore, MAX_SCRUBBER_MINUTE, PLAYBACK_TICK_MS } = await import(
  '../../store/useUiStore.ts'
);
const { deriveBreakerState } = await import('../breakerCore.ts');
const { createDexieBreakerSync, useDexieBreakerSync } = await import('../dexieBreakerSync.ts');
const { BreakerSyncProvider } = await import('../BreakerSyncProvider.tsx');
const { useBreakerSync } = await import('../useBreakerSync.ts');

let dbCounter = 0;
const openDbs: BreakerDexieDb[] = [];

function createTestDb(): BreakerDexieDb {
  const db = new BreakerDexieDb(`breaker-t10-test-${++dbCounter}-${Date.now()}`, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  return db;
}

afterEach(async () => {
  rtl.cleanup();
  useUiStore.getState().resetUi();
  for (const db of openDbs.splice(0)) {
    db.close();
    await db.delete();
  }
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe('useUiStore — Tactical Client UI State', () => {
  test('clamps scrubberMinute to 0..240 and updates zone, node, drawer, hover, and crew state', () => {
    const store = useUiStore.getState();
    expect(store.scrubberMinute).toBe(0);
    expect(store.isPlaying60x).toBe(false);
    expect(store.selectedZone).toBe('ALL');
    expect(store.activeDrawer).toBe('NONE');

    store.setScrubberMinute(-25);
    expect(useUiStore.getState().scrubberMinute).toBe(0);

    store.setScrubberMinute(999);
    expect(useUiStore.getState().scrubberMinute).toBe(MAX_SCRUBBER_MINUTE);

    store.setScrubberMinute(65.4);
    expect(useUiStore.getState().scrubberMinute).toBe(65);

    store.setSelectedZone('PRAGA_POLNOC');
    store.setSelectedNodeId('szpital-praski-dializy');
    store.setIsHoveringIntervention(true);
    store.setActiveDrawer('CONFLICT');
    store.setActiveCrewId(101);

    const updated = useUiStore.getState();
    expect(updated.selectedZone).toBe('PRAGA_POLNOC');
    expect(updated.selectedNodeId).toBe('szpital-praski-dializy');
    expect(updated.isHoveringIntervention).toBe(true);
    expect(updated.activeDrawer).toBe('CONFLICT');
    expect(updated.activeCrewId).toBe(101);

    updated.resetUi();
    const reset = useUiStore.getState();
    expect(reset.scrubberMinute).toBe(0);
    expect(reset.isPlaying60x).toBe(false);
    expect(reset.selectedZone).toBe('ALL');
    expect(reset.selectedNodeId).toBeNull();
    expect(reset.isHoveringIntervention).toBe(false);
    expect(reset.activeDrawer).toBe('NONE');
  });

  test('60x playback advances scrubberMinute and stops cleanly at MAX_SCRUBBER_MINUTE', async () => {
    useUiStore.getState().setScrubberMinute(232);
    useUiStore.getState().togglePlaying60x();
    expect(useUiStore.getState().isPlaying60x).toBe(true);

    await new Promise((res) => setTimeout(res, PLAYBACK_TICK_MS * 3));

    expect(useUiStore.getState().scrubberMinute).toBe(MAX_SCRUBBER_MINUTE);
    expect(useUiStore.getState().isPlaying60x).toBe(false);
  });
});

describe('deriveBreakerState — Pure Derivation & Performance (<10 ms)', () => {
  test('computes live cascade, catalog PLAN PDF baseline drift, and optimalPlan in <10 ms', () => {
    const params = {
      instance: WARSAW_MCZK_INSTANCE,
      events: [
        DEMO_EVENT_1_GPZ_DOWN,
        DEMO_EVENT_2A_PUMP_OPTIMISTIC,
        DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
      ],
      assets: DEFAULT_EMERGENCY_ASSETS,
      scrubberMinute: 0,
      zoneFilter: 'ALL' as const,
      horizonMinutes: 240,
    };
    // Warm up JSC JIT before measuring steady-state recompute budget (same as scripts/spike.ts).
    for (let w = 0; w < 5; w++) {
      deriveBreakerState(params);
    }

    const t0 = performance.now();
    const state = deriveBreakerState(params);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(10);
    expect(state.conflicts).toHaveLength(1);
    expect(state.conflicts[0]!.nodeId).toBe('pompownia-praga');

    // Live field reality vs static catalog PLAN PDF drift (NOTES §8)
    expect(state.simulationResult.nodeForecasts['szpital-praski-dializy']!.failsAtMinute).toBe(47);
    expect(state.catalogBaselineResult.nodeForecasts['szpital-praski-dializy']!.failsAtMinute).toBe(65);
    expect(state.simulationResult.commsBlackoutHorizonMinute).toBe(82);

    expect(
      state.optimalPlan.placements.map((p) => `${p.assetId}->${p.targetNodeId}`).sort()
    ).toEqual([
      'gen-mobilny-1->pompownia-praga',
      'gen-mobilny-2->lte-praga-centralna',
    ]);
  });

  test('after dispatch, optimalPlan builds on the rescued forecast (dispatched assets stay committed)', () => {
    const base = {
      instance: WARSAW_MCZK_INSTANCE,
      assets: DEFAULT_EMERGENCY_ASSETS,
      events: [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
    };
    const before = deriveBreakerState(base);
    const dispatches = before.optimalPlan.placements.map((p, i) => {
      const node = WARSAW_MCZK_INSTANCE.nodes.find((n) => n.id === p.targetNodeId)!;
      const asset = DEFAULT_EMERGENCY_ASSETS.find((a) => a.id === p.assetId)!;
      return createFieldEvent({
        eventType: 'DISPATCH_INTERVENTION',
        nodeNumericId: node.numericId,
        status: 'DOWN',
        bufferMinutes: p.addedBufferMinutes,
        parentHash: 0,
        hlc: { wallTimeMs: Date.parse('2026-12-05T17:21:00Z'), logicalCounter: i, actorId: 900 },
        payloadMeta: encodeDispatchMeta(asset.numericAssetId, p.etaMinutes),
      }).event;
    });

    const after = deriveBreakerState({ ...base, events: [...base.events, ...dispatches] });
    const liveLost = WARSAW_MCZK_INSTANCE.nodes.filter(
      (n) => after.simulationResult.nodeForecasts[n.id]!.failsAtMinute !== null
    );

    // The plan's baseline is the live forecast: no phantom blackout, same people at risk.
    expect(after.simulationResult.commsBlackoutHorizonMinute).toBeNull();
    expect(after.optimalPlan.baselineCommsBlackoutMinute).toBeNull();
    expect(after.optimalPlan.baselinePeopleAtRisk).toBe(liveLost.reduce((sum, n) => sum + n.peopleAffected, 0));
    // Never re-plans a committed asset, never targets a node that is already saved.
    for (const p of after.optimalPlan.placements) {
      expect(['gen-mobilny-1', 'gen-mobilny-2']).not.toContain(p.assetId);
      expect(liveLost.map((n) => n.id)).toContain(p.targetNodeId);
    }
    expect(after.optimalPlan.savedNodeIds).not.toContain('szpital-praski-dializy');
  });
});

describe('BreakerSync seam over the Dexie implementation (T10a)', () => {
  test('the provider serves useBreakerSync(); markOutboxSynced empties the offline outbox', async () => {
    const db = createTestDb();
    const transport = createSyncTransport({
      db,
      role: 'FIELD',
      relayUrl: null,
      simulatedOffline: true,
      createBroadcastChannel: null,
    });
    await transport.start();
    const implementation = createDexieBreakerSync({ role: 'FIELD', db, transport });
    expect(implementation.kind).toBe('dexie');

    const { result, unmount } = rtl.renderHook(() => useBreakerSync(), {
      wrapper: ({ children }) => createElement(BreakerSyncProvider, { implementation, children }),
    });

    await rtl.act(async () => {
      await result.current.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'DOWN', bufferMinutes: 0 });
    });
    await rtl.waitFor(() => {
      expect(result.current.outboxEvents).toHaveLength(1);
      expect(result.current.telemetry.outboxEventCount).toBe(1);
    });

    // Checking a topology file changes nothing.
    expect(result.current.actions.validateTopologyJson('{bad json').ok).toBe(false);
    expect(result.current.actions.validateTopologyJson(JSON.stringify(WARSAW_MCZK_INSTANCE)).ok).toBe(true);

    await rtl.act(async () => {
      expect(await result.current.actions.markOutboxSynced()).toBe(1);
    });
    await rtl.waitFor(() => {
      expect(result.current.outboxEvents).toHaveLength(0);
      expect(result.current.telemetry.outboxEventCount).toBe(0);
    });
    expect(result.current.events).toHaveLength(1);

    unmount();
    transport.stop();
  });

  test('a double click on dispatch stores one 28 B event per placement', async () => {
    const db = createTestDb();
    const transport = createSyncTransport({ db, role: 'HQ', relayUrl: null, createBroadcastChannel: null });
    await transport.start();
    const { result, unmount } = rtl.renderHook(() => useDexieBreakerSync({ role: 'HQ', db, transport }));

    await rtl.act(async () => {
      await result.current.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'DOWN', bufferMinutes: 0 });
    });
    await rtl.waitFor(() => expect(result.current.optimalPlan.placements).toHaveLength(2));

    const plan = result.current.optimalPlan;
    await rtl.act(async () => {
      await Promise.all([result.current.actions.dispatchPlan(plan), result.current.actions.dispatchPlan(plan)]);
    });
    await rtl.waitFor(() => expect(result.current.dispatchedPlacements).toHaveLength(2));
    // A later click with the same stale plan adds nothing either.
    await rtl.act(async () => {
      expect(await result.current.actions.dispatchPlan(plan)).toHaveLength(0);
    });
    expect(result.current.events.filter((e) => e.eventType === 'DISPATCH_INTERVENTION')).toHaveLength(2);

    unmount();
    transport.stop();
  });

  test('after a reload, a new report sorts after a stored log stamped ahead of the device clock', async () => {
    const db = createTestDb();
    const ahead = createFieldEvent({
      nodeNumericId: 1,
      status: 'DOWN',
      bufferMinutes: 0,
      parentHash: 0,
      hlc: { wallTimeMs: Date.now() + 86_400_000, logicalCounter: 0, actorId: 101 },
    });
    await appendEvents([ahead.bytes], { via: 'BROADCAST_CHANNEL' }, db);
    const transport = createSyncTransport({ db, role: 'HQ', relayUrl: null, createBroadcastChannel: null });
    await transport.start();
    const { result, unmount } = rtl.renderHook(() => useDexieBreakerSync({ role: 'HQ', db, transport }));
    // Load the stored log inside act(): after another test file has torn down its DOM, React's scheduler
    // no longer flushes updates made outside it. An empty ingest stores nothing and re-reads the database.
    await rtl.act(async () => {
      await result.current.actions.ingestEvents([], 'BROADCAST_CHANNEL');
    });
    await rtl.waitFor(() => expect(result.current.events).toHaveLength(1));

    await rtl.act(async () => {
      await result.current.actions.reportNodeStatus({ nodeId: 'pompownia-praga', status: 'DOWN', bufferMinutes: 0 });
    });
    await rtl.waitFor(() => expect(result.current.events).toHaveLength(2));
    expect(result.current.events[0]!.eventId).toBe(ahead.event.eventId);

    unmount();
    transport.stop();
  });
});

describe('useDexieBreakerSync — Hook Lifecycle & T15 Handoffs', () => {
  test('reportNodeStatus -> simulationResult & optimalPlan -> dispatchPlan -> resetDemo', async () => {
    const db = createTestDb();
    const transport = createSyncTransport({
      db,
      role: 'HQ',
      relayUrl: null,
      createBroadcastChannel: null,
    });
    await transport.start();

    const { result, unmount } = rtl.renderHook(() =>
      useDexieBreakerSync({ role: 'HQ', db, transport })
    );

    // Wait for initial nominal baseline
    await rtl.waitFor(() => {
      expect(result.current.instance.instanceId).toBe('mczk-warszawa');
      expect(result.current.simulationResult.urgencyQueue).toHaveLength(0);
    });

    // Act I: report GPZ Praga-Północ DOWN
    await rtl.act(async () => {
      await result.current.actions.reportNodeStatus({
        nodeId: 'gpz-praga-polnoc',
        status: 'DOWN',
        bufferMinutes: 0,
        requestedResource: 'REPAIR_CREW',
        actorId: 101,
      });
    });

    await rtl.waitFor(() => {
      expect(result.current.simulationResult.nodeForecasts['pompownia-praga']!.failsAtMinute).toBe(18);
      expect(result.current.simulationResult.nodeForecasts['szpital-praski-dializy']!.failsAtMinute).toBe(65);
      expect(result.current.simulationResult.commsBlackoutHorizonMinute).toBe(82);
    });

    const plan = result.current.optimalPlan;
    expect(plan.placements.map((p) => `${p.assetId}->${p.targetNodeId}`).sort()).toEqual([
      'gen-mobilny-1->pompownia-praga',
      'gen-mobilny-2->lte-praga-centralna',
    ]);

    // Dispatch optimal plan -> cascade arrested (NOTES §1.3 & §1.4)
    await rtl.act(async () => {
      await result.current.actions.dispatchPlan(plan);
    });

    await rtl.waitFor(() => {
      expect(result.current.reconciledStates['pompownia-praga']!.dispatchedAssetIds).toContain(
        'gen-mobilny-1'
      );
      expect(result.current.reconciledStates['lte-praga-centralna']!.dispatchedAssetIds).toContain(
        'gen-mobilny-2'
      );
      expect(
        result.current.simulationResult.nodeForecasts['szpital-praski-dializy']!.failsAtMinute
      ).toBeNull();
      expect(result.current.simulationResult.commsBlackoutHorizonMinute).toBeNull();
    });

    // Reset demo restores nominal state
    await rtl.act(async () => {
      await result.current.actions.resetDemo();
    });

    await rtl.waitFor(() => {
      expect(result.current.events).toHaveLength(0);
      expect(result.current.simulationResult.urgencyQueue).toHaveLength(0);
    });

    unmount();
    transport.stop();
  });

  test('Act II -> Act III via QR payload AND via VHF radio code (T15 Extra Done-When)', async () => {
    const scenarios: readonly ('QR' | 'RADIO')[] = ['QR', 'RADIO'];

    for (const mode of scenarios) {
      const db = createTestDb();
      const transport = createSyncTransport({
        db,
        role: 'HQ',
        relayUrl: null,
        createBroadcastChannel: null,
      });
      await transport.start();

      const { result, unmount } = rtl.renderHook(() =>
        useDexieBreakerSync({ role: 'HQ', db, transport })
      );

      // Seed GPZ DOWN + Patrol #103 optimistic 40m report
      await rtl.act(async () => {
        await result.current.actions.ingestEvents(
          [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC],
          'BROADCAST_CHANNEL'
        );
      });

      // Ingest Basement #102 report via QR or VHF radio
      await rtl.act(async () => {
        if (mode === 'QR') {
          const qr = encodeOutboxQrPayload([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT]);
          expect(qr.ok).toBe(true);
          if (qr.ok) {
            const ingestRes = await result.current.actions.ingestQrPayload(qr.payload);
            expect(ingestRes.ok).toBe(true);
          }
        } else {
          const radioRes = await result.current.actions.ingestRadioCode('BRK1-N002-G000-90D5');
          expect(radioRes.ok).toBe(true);
          if (radioRes.ok) {
            expect(radioRes.event.parentHash).toBe(0);
          }
        }
      });

      // Conflict flagged, hospital drops to T+47m (while catalog baseline stays T+65m)
      await rtl.waitFor(() => {
        expect(result.current.conflicts).toHaveLength(1);
        expect(result.current.conflicts[0]!.nodeId).toBe('pompownia-praga');
        expect(
          result.current.simulationResult.nodeForecasts['szpital-praski-dializy']!.failsAtMinute
        ).toBe(47);
        expect(
          result.current.catalogBaselineResult.nodeForecasts['szpital-praski-dializy']!
            .failsAtMinute
        ).toBe(65);
      });

      // Dispatch optimal plan -> hospital & LTE saved on BOTH QR and radio paths!
      await rtl.act(async () => {
        await result.current.actions.dispatchPlan(result.current.optimalPlan);
      });

      await rtl.waitFor(() => {
        expect(
          result.current.simulationResult.nodeForecasts['szpital-praski-dializy']!.failsAtMinute
        ).toBeNull();
        expect(result.current.simulationResult.commsBlackoutHorizonMinute).toBeNull();
      });

      // Resolve conflict cleanly
      const chosenId = result.current.conflicts[0]!.competingEvents.find(
        (e) => e.status === 'DOWN'
      )!.eventId;
      await rtl.act(async () => {
        await result.current.actions.resolveConflict('pompownia-praga', chosenId);
      });

      await rtl.waitFor(() => {
        expect(result.current.conflicts).toHaveLength(0);
      });

      unmount();
      transport.stop();
    }
  });

  test('importTopologyJson activates valid topology and wipes stale events (NOTES §6.2), while rejecting invalid JSON', async () => {
    const db = createTestDb();
    const transport = createSyncTransport({
      db,
      role: 'HQ',
      relayUrl: null,
      createBroadcastChannel: null,
    });
    await transport.start();

    const { result, unmount } = rtl.renderHook(() =>
      useDexieBreakerSync({ role: 'HQ', db, transport })
    );

    await rtl.act(async () => {
      await result.current.actions.reportNodeStatus({
        nodeId: 'gpz-praga-polnoc',
        status: 'DOWN',
        bufferMinutes: 0,
      });
    });

    await rtl.waitFor(() => {
      expect(result.current.events).toHaveLength(1);
    });

    // Invalid JSON preserves active topology and existing events
    await rtl.act(async () => {
      const bad = await result.current.actions.importTopologyJson('{bad json');
      expect(bad.ok).toBe(false);
    });
    expect(result.current.instance.instanceId).toBe('mczk-warszawa');
    expect(result.current.events).toHaveLength(1);

    // Valid custom topology swaps instance and clears stale events
    const customInstance: AdministrativeInstance = {
      ...WARSAW_MCZK_INSTANCE,
      instanceId: 'pczk-klodzko',
      name: 'PCZK Kłodzko',
      level: 'PCZK_COUNTY',
    };

    await rtl.act(async () => {
      const ok = await result.current.actions.importTopologyJson(
        JSON.stringify(customInstance)
      );
      expect(ok.ok).toBe(true);
    });

    await rtl.waitFor(() => {
      expect(result.current.instance.instanceId).toBe('pczk-klodzko');
      expect(result.current.events).toHaveLength(0);
    });

    unmount();
    transport.stop();
  });

  test('single ingestEvents funnel is idempotent and simulatedOffline queues outbox events', async () => {
    const db = createTestDb();
    const transport = createSyncTransport({
      db,
      role: 'FIELD',
      relayUrl: null,
      simulatedOffline: true,
      createBroadcastChannel: null,
    });
    await transport.start();

    const { result, unmount } = rtl.renderHook(() =>
      useDexieBreakerSync({ role: 'FIELD', db, transport })
    );

    await rtl.act(async () => {
      await result.current.actions.requestResource({
        nodeId: 'pompownia-praga',
        resource: 'MOBILE_GENERATOR',
        status: 'DOWN',
        bufferMinutes: 0,
        actorId: 102,
      });
    });

    await rtl.waitFor(() => {
      expect(result.current.telemetry.simulatedOffline).toBe(true);
      expect(result.current.outboxEvents).toHaveLength(1);
    });

    // Re-ingesting the same event via another transport produces 0 duplicates
    const existing = result.current.events[0]!;
    await rtl.act(async () => {
      const dup = await result.current.actions.ingestEvents(
        [existing],
        'QR_AIRGAP'
      );
      expect(dup.inserted).toHaveLength(0);
      expect(dup.duplicateEventIds).toEqual([existing.eventId]);
    });
    expect(result.current.events).toHaveLength(1);

    unmount();
    transport.stop();
  });
});
