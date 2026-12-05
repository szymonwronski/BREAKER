/**
 * T15 — Post-Wave-1 stabilization guards. Each block pins one fixed NOTES.md item so it
 * cannot silently regress once Wave 2/3 start building on top of Wave 1.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEFAULT_EMERGENCY_ASSETS,
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  WARSAW_MCZK_INSTANCE,
  decodeVoiceRadioCode,
  type BreakerEvent,
  type OperationalStatus,
} from '../../contracts/index.ts'
import { simulateCascade } from '../engine/cascade.ts'
import { MAX_SCRUBBER_MINUTE, PLAYBACK_MINUTES_PER_TICK, PLAYBACK_TICK_MS } from '../store/useUiStore.ts'
import { computeOptimalIntervention, forecastFailMinutes } from '../engine/solver.ts'
import { createFieldEvent, reconcileEventLog } from '../sync/crdt.ts'
import { relayUrls, resolveTlsFromEnv } from '../../server/relay.ts'
import viteConfig from '../../vite.config.ts'

const ROOT = resolve(import.meta.dir, '../..')
const readRepoFile = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
// tsconfig files are JSONC: drop whole-line block comments only, so glob strings in "include" stay intact.
const readJsonc = (rel: string): unknown => JSON.parse(readRepoFile(rel).replace(/^\s*\/\*.*\*\/\s*$/gm, ''))
const INSTANCE = WARSAW_MCZK_INSTANCE
const ASSETS = DEFAULT_EMERGENCY_ASSETS
const BASEMENT_RADIO_CODE = 'BRK1-N002-G000-90D5'
const T_18_10 = Date.parse('2026-12-05T17:10:00Z')

/** Act II basement report entered at HQ from a VHF radio call instead of the QR frame. */
const radioEvent = () => decodeVoiceRadioCode(BASEMENT_RADIO_CODE, T_18_10, 102)

/** Pump report with an explicit status/buffer, competing with the patrol's 40m report. */
function pumpReport(status: OperationalStatus, bufferMinutes: number): BreakerEvent {
  return createFieldEvent({
    nodeNumericId: 2,
    status,
    requestedResource: 'MOBILE_GENERATOR',
    bufferMinutes,
    parentHash: 0,
    hlc: { wallTimeMs: T_18_10, logicalCounter: 0, actorId: 102 },
  }).event
}

/** Runs Act II -> Act III: reconcile, BREAK CASCADE, then forecast with the dispatched plan. */
function dispatchFlow(pumpEvent: BreakerEvent) {
  const states = reconcileEventLog(
    INSTANCE.nodes,
    [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC, pumpEvent],
    ASSETS,
  )
  const before = simulateCascade(INSTANCE, { horizonMinutes: 240, evaluatedAtMinute: 0, reconciledStates: states })
  const plan = computeOptimalIntervention(INSTANCE, states, ASSETS, 240)
  const after = simulateCascade(INSTANCE, {
    horizonMinutes: 240,
    evaluatedAtMinute: 0,
    reconciledStates: states,
    hypotheticalPlacements: plan.placements,
  })
  return { states, before, plan, after }
}

describe('NOTES 1.1: radio-path rescue (engine + codec fix)', () => {
  test('radio code G decodes to the DOWN 0m generator request the crew reported', () => {
    const ev = radioEvent()
    expect(ev).toMatchObject({
      eventType: 'RESOURCE_REQUEST',
      nodeNumericId: 2,
      status: 'DOWN',
      requestedResource: 'MOBILE_GENERATOR',
      bufferMinutes: 0,
    })
  })

  const variants: [string, () => BreakerEvent][] = [
    ['QR frame (DEMO_EVENT_2B)', () => DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
    ['VHF radio code', radioEvent],
    ['CRITICAL 0m report', () => pumpReport('CRITICAL', 0)],
    ['BACKUP 0m report', () => pumpReport('BACKUP', 0)],
  ]

  for (const [label, makeEvent] of variants) {
    test(`${label}: hospital T+47 before dispatch, cascade arrested after ZADYSPOJ`, () => {
      const { states, before, plan, after } = dispatchFlow(makeEvent())
      expect(states['pompownia-praga']!.dispute).not.toBeNull()
      expect(before.nodeForecasts['szpital-praski-dializy']!.failsAtMinute).toBe(47)
      expect(before.commsBlackoutHorizonMinute).toBe(82)

      expect(plan.placements.map((p) => `${p.assetId}->${p.targetNodeId}`).sort()).toEqual([
        'gen-mobilny-1->pompownia-praga',
        'gen-mobilny-2->lte-praga-centralna',
      ])
      for (const id of ['pompownia-praga', 'szpital-praski-dializy', 'lte-praga-centralna']) {
        expect({ id, failsAtMinute: after.nodeForecasts[id]!.failsAtMinute }).toEqual({ id, failsAtMinute: null })
      }
      expect(after.commsBlackoutHorizonMinute).toBeNull()
    })

    test(`${label}: cascade engine and solver agree on every saved/lost node`, () => {
      const { states, plan, after } = dispatchFlow(makeEvent())
      const solverForecast = forecastFailMinutes(INSTANCE, states, plan.placements, 240)
      for (const node of INSTANCE.nodes) {
        const engineLost = after.nodeForecasts[node.id]!.failsAtMinute !== null
        const solverLost = solverForecast[node.id] !== null
        expect({ id: node.id, engineLost }).toEqual({ id: node.id, engineLost: solverLost })
      }
    })
  }

  test('an on-time placement still extends a reported buffer instead of restoring it', () => {
    const states = reconcileEventLog(INSTANCE.nodes, [DEMO_EVENT_1_GPZ_DOWN, pumpReport('BACKUP', 30)], ASSETS)
    const placement = {
      assetId: 'gen-mobilny-1',
      assetName: 'Agregat Mobilny #1',
      targetNodeId: 'pompownia-praga',
      targetNodeName: 'Pompownia',
      providesResource: 'POWER' as const,
      addedBufferMinutes: 360,
      etaMinutes: 14,
      arrivalMarginMinutes: 16,
    }
    const sim = simulateCascade(INSTANCE, {
      horizonMinutes: 500,
      evaluatedAtMinute: 0,
      reconciledStates: states,
      hypotheticalPlacements: [placement],
    })
    expect(sim.nodeForecasts['pompownia-praga']!.failsAtMinute).toBe(30 + 360)
  })
})

describe('NOTES 1.5: HTTPS / wss:// for phones on the LAN', () => {
  test('vite dev + preview serve self-signed HTTPS on all interfaces', () => {
    const plugins = ((viteConfig.plugins ?? []) as unknown[]).flat(3) as ({ name?: string } | null)[]
    expect(plugins.some((p) => p?.name === 'vite:basic-ssl')).toBe(true)
    expect(viteConfig.server?.host).toBe(true)
    expect(viteConfig.preview?.host).toBe(true)
  })

  test('relay TLS is opt-in via BREAKER_TLS_CERT / BREAKER_TLS_KEY', () => {
    const files: Record<string, string> = { '/c.pem': 'CERT', '/k.pem': 'KEY' }
    const read = (path: string) => files[path]!
    expect(resolveTlsFromEnv({}, read)).toBeNull()
    expect(resolveTlsFromEnv({ BREAKER_TLS_CERT: '/c.pem', BREAKER_TLS_KEY: '/k.pem' }, read)).toEqual({
      cert: 'CERT',
      key: 'KEY',
    })
    expect(() => resolveTlsFromEnv({ BREAKER_TLS_CERT: '/c.pem' }, read)).toThrow(/both/)
    expect(() => resolveTlsFromEnv({ BREAKER_TLS_KEY: '/k.pem' }, read)).toThrow(/both/)
  })

  test('relay advertises wss:// and https:// when TLS is on', () => {
    expect(relayUrls(8787, true)).toEqual({ url: 'wss://127.0.0.1:8787', httpUrl: 'https://127.0.0.1:8787' })
    expect(relayUrls(8787, false)).toEqual({ url: 'ws://127.0.0.1:8787', httpUrl: 'http://127.0.0.1:8787' })
  })
})

describe('NOTES 3.1 / 3.3: typecheck covers every project', () => {
  test('root tsconfig references app, node, tests, server and scripts+contracts', () => {
    const refs = (readJsonc('tsconfig.json') as { references: { path: string }[] }).references.map((r) => r.path)
    expect(refs.sort()).toEqual(
      ['./server/tsconfig.json', './tsconfig.app.json', './tsconfig.node.json', './tsconfig.scripts.json', './tsconfig.test.json'].sort(),
    )
    const scripts = readJsonc('tsconfig.scripts.json') as {
      include: string[]
      compilerOptions: Record<string, unknown>
    }
    expect(scripts.include).toEqual(['scripts/**/*.ts', 'contracts/**/*.ts'])
    expect(scripts.compilerOptions).toMatchObject({ strict: true, noUncheckedIndexedAccess: true })
  })

  test('package.json typecheck runs tsc -b and AGENTS.md no longer prescribes a no-op tsc --noEmit gate', () => {
    expect((JSON.parse(readRepoFile('package.json')) as { scripts: Record<string, string> }).scripts.typecheck).toBe('tsc -b')
    expect(readRepoFile('AGENTS.md')).not.toMatch(/`tsc --noEmit` (BEFORE|passes)/)
  })
})

describe('N1: docs/DEMO.md narration matches computed values', () => {
  const demo = readRepoFile('docs/DEMO.md')
  const { before, plan, after } = dispatchFlow(DEMO_EVENT_2B_PUMP_DEAD_CONFLICT)
  const baseline = simulateCascade(INSTANCE, {
    horizonMinutes: 240,
    evaluatedAtMinute: 0,
    reconciledStates: reconcileEventLog(INSTANCE.nodes, [DEMO_EVENT_1_GPZ_DOWN], ASSETS),
  })
  const failsAt = (sim: typeof baseline, id: string) => sim.nodeForecasts[id]!.failsAtMinute

  test('Act I urgency countdowns', () => {
    expect(demo).toContain(`\`T+${failsAt(baseline, 'pompownia-praga')}m\` — **Pompownia Strefowa Praga**`)
    expect(demo).toContain(`\`T+${failsAt(baseline, 'schron-osir-targowek')}m\` — **Hala Ewakuacyjna OSiR Targówek**`)
    expect(demo).toContain(`\`T+${failsAt(baseline, 'szpital-praski-dializy')}m\` — **Szpital Praski`)
    expect(demo).toContain(`\`T+${baseline.commsBlackoutHorizonMinute}m\` — **Węzeł LTE Praga-Centralna**`)
    expect(demo).toContain(`\`T+${failsAt(baseline, 'szpital-kopernika')}m\` even hits \`Szpital Dziecięcy Kopernika\``)
  })

  test('Act I PLAY 60× duration matches the store playback constants', () => {
    const seconds = (MAX_SCRUBBER_MINUTE / PLAYBACK_MINUTES_PER_TICK) * PLAYBACK_TICK_MS / 1000
    expect(demo).toContain(`runs \`T+0m → T+${MAX_SCRUBBER_MINUTE}m\` in ${seconds} seconds`)
  })

  test('Act II pessimistic hospital jump (plan-vs-reality drift badge)', () => {
    const planMinutes = failsAt(baseline, 'szpital-praski-dializy')!
    const realMinutes = failsAt(before, 'szpital-praski-dializy')!
    expect(demo).toContain(`REALIA Z TERENU: T+${realMinutes}m (ODCHYLENIE -${planMinutes - realMinutes}m)`)
    expect(demo).toContain(`~~PLAN PDF: 240m / ${planMinutes}m~~`)
  })

  test('Act III HUD headline, margins and delayed dependents', () => {
    const hud = /PREVENTABLE CASCADE CUT: ([\d.]+)% · SAVED: ([\d,]+) OSÓB · (\d+) SZPITALE/.exec(demo)
    expect(hud).not.toBeNull()
    expect(Number(hud![1])).toBe(plan.cascadeReductionPercent)
    expect(Number(hud![2]!.replaceAll(',', ''))).toBe(plan.peopleSaved)
    expect(Number(hud![3])).toBe(plan.criticalFacilitiesSaved)

    const margin = (target: string) => plan.placements.find((p) => p.targetNodeId === target)!.arrivalMarginMinutes
    expect(demo).toContain(`= \`+${margin('pompownia-praga')}m\` safety margin`)
    expect(demo).toContain(`= \`+${margin('lte-praga-centralna')}m\` margin`)

    for (const id of ['przychodnia-jagiellonska', 'schron-sp50-praga']) {
      expect(demo).toContain(`\`T+${failsAt(before, id)}m → T+${failsAt(after, id)}m\``)
    }
  })
})
