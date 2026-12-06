import { useState } from 'react'
import { decodeRequestSet, type BreakerEvent } from '../../contracts/index.ts'
import { getActorProfile } from '../field/fieldMeta.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { PixelIcon, Switch, Tag, Countdown, cx, formatCountdown } from '../ui/index.ts'
import { REQUEST_LABEL, STATUS_LABEL, formatClock } from './overlayCopy.ts'

interface Branch {
  readonly key: string
  /** The leaf the resolve points at; identical leaves collapse into the first one (NOTES §1.2). */
  readonly event: BreakerEvent
  readonly actorIds: readonly number[]
  readonly latestWallTimeMs: number
}

/** One branch per distinct `(status, buffer, request set)`. */
function collapseLeaves(events: readonly BreakerEvent[]): Branch[] {
  const byKey = new Map<string, Branch>()
  for (const event of events) {
    const key = `${event.status}|${event.bufferMinutes}|${decodeRequestSet(event).join('+')}`
    const seen = byKey.get(key)
    byKey.set(key, {
      key,
      event: seen?.event ?? event,
      actorIds: [...(seen?.actorIds ?? []), event.hlc.actorId],
      latestWallTimeMs: Math.max(seen?.latestWallTimeMs ?? 0, event.hlc.wallTimeMs),
    })
  }
  return [...byKey.values()]
}

function ConflictBranchCard({ branch, selected, active, onSelect }: { branch: Branch; selected: boolean; active: boolean; onSelect: () => void }) {
  const { event } = branch
  const requests = decodeRequestSet(event).map((r) => REQUEST_LABEL[r])
  const avatars = branch.actorIds
    .map((id) => getActorProfile(id))
    .filter((p): p is NonNullable<typeof p> => p !== null)

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-component={selected ? 'StatusOption' : 'ConflictBranchCard'}
      data-state={selected ? 'selected' : 'default'}
      onClick={onSelect}
      className={cx(
        'box-border flex w-full cursor-pointer items-start gap-3 px-4 py-3.5 text-left text-text',
        selected ? 'border-2 border-text bg-text/4' : 'border border-line-2 bg-transparent',
      )}
    >
      <span
        aria-hidden="true"
        className={cx('mt-0.5 box-border flex size-4.5 flex-none items-center justify-center border-2', selected ? 'border-text' : 'border-text-3')}
      >
        {selected && <span className="size-2 bg-text" />}
      </span>
      {avatars.length > 0 && (
        <span className="flex flex-none items-center -space-x-1.5">
          {avatars.map((profile) => (
            <img
              key={profile.id}
              src={profile.avatarUrl}
              alt=""
              width={28}
              height={28}
              data-component="CrewAvatar"
              data-crew-id={profile.id}
              className="pixelated block size-7 flex-none border border-line-2 bg-oled"
            />
          ))}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex items-baseline justify-between gap-3">
          <span className="brk-tag text-[15px] leading-5 font-medium text-alert">
            {STATUS_LABEL[event.status]} · {event.bufferMinutes}m
          </span>
          <span className="brk-mono text-xs text-text-3">{formatClock(branch.latestWallTimeMs)}</span>
        </span>
        <Tag>
          {branch.actorIds.map((id) => `Brygada #${id}`).join(' + ')}
          {!active && ' · gałąź równoległa'}
        </Tag>
        {(requests.length > 0 || selected) && (
          <span className="mt-0.5 flex flex-wrap gap-2">
            {requests.map((request) => (
              <Tag key={request} tone="text" outline className="brk-mono normal-case tracking-normal">[ REQ: {request} ]</Tag>
            ))}
            {selected && <span className="brk-tag bg-text px-2 py-0.5 text-[11px] leading-4 font-medium text-canvas">Aktywny w prognozie</span>}
          </span>
        )}
      </span>
    </button>
  )
}

/** HQ · 2: the CRDT conflict drawer in the right rail. */
export function ConflictDrawer() {
  const { conflicts, instance, simulationResult, catalogBaselineResult, actions } = useBreakerSync()
  const selectedNodeId = useUiStore((s) => s.selectedNodeId)
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const [choice, setChoice] = useState<{ nodeId: string; key: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const dispute = conflicts.find((c) => c.nodeId === selectedNodeId) ?? conflicts[0]
  if (!dispute) return <aside data-component="ConflictInspector" data-state="empty" />

  const branches = collapseLeaves(dispute.competingEvents)
  // The branch the forecast already runs on: the one that carries the pessimistic state.
  const active =
    branches.find((b) => b.event.status === dispute.pessimisticStatus && b.event.bufferMinutes === dispute.pessimisticBufferMinutes) ??
    branches[0]
  const chosen = (choice?.nodeId === dispute.nodeId ? branches.find((b) => b.key === choice.key) : undefined) ?? active
  const node = instance.nodes.find((n) => n.id === dispute.nodeId)

  // The facility whose forecast the disagreement moves: a medical node first (earliest failure), else the earliest.
  const moved = Object.values(simulationResult.nodeForecasts)
    .filter((f) => f.failsAtMinute !== null && f.optimisticFailsAtMinute !== null && f.optimisticFailsAtMinute !== f.failsAtMinute)
    .sort((a, b) => (a.failsAtMinute ?? 0) - (b.failsAtMinute ?? 0))
  const downstream = moved.find((f) => instance.nodes.find((n) => n.id === f.nodeId)?.type === 'MEDICAL') ?? moved[0]
  const downstreamNode = downstream && instance.nodes.find((n) => n.id === downstream.nodeId)
  const catalogFails = downstream ? (catalogBaselineResult.nodeForecasts[downstream.nodeId]?.failsAtMinute ?? null) : null
  const drift = downstream?.failsAtMinute != null && catalogFails !== null ? downstream.failsAtMinute - catalogFails : null

  const resolve = async () => {
    if (!chosen || busy) return
    setBusy(true)
    try {
      await actions.resolveConflict(dispute.nodeId, chosen.event.eventId)
      setActiveDrawer('NONE')
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside data-component="ConflictInspector" data-state="open" className="flex min-w-0 flex-col bg-card">
      <div aria-hidden="true" className="brk-stripes h-1 flex-none" />
      <section className="flex min-h-0 flex-col gap-4 overflow-auto px-7 py-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <h2 className="brk-tag m-0 text-[13px] leading-4.5 font-medium">
              Konflikt CRDT // {node?.name ?? dispute.nodeId} (#{String(dispute.nodeNumericId).padStart(3, '0')})
            </h2>
            <Tag>Reguła: safety-first (wariant pesymistyczny)</Tag>
          </div>
          <button
            type="button"
            aria-label="Zamknij"
            data-component="CloseButton"
            onClick={() => setActiveDrawer('NONE')}
            className="flex size-9 flex-none cursor-pointer items-center justify-center border border-line bg-transparent text-text-2"
          >
            <PixelIcon name="close" size={14} />
          </button>
        </div>

        <div role="radiogroup" aria-label="Stan do zatwierdzenia" data-component="BranchPicker" className="flex flex-col gap-2.5">
          {branches.map((branch) => (
            <ConflictBranchCard
              key={branch.key}
              branch={branch}
              selected={branch.key === chosen?.key}
              active={branch.key === active?.key}
              onSelect={() => setChoice({ nodeId: dispute.nodeId, key: branch.key })}
            />
          ))}
        </div>

        {downstream && downstreamNode && (
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <Tag className="text-xs leading-4">{downstreamNode.name}</Tag>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <Tag tone="text-3" className="leading-3.5">Pesymistyczny</Tag>
                <Countdown minutes={downstream.failsAtMinute} size={44} />
              </div>
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-0.5">
                  <Tag tone="text-3" className="leading-3.5">Optymistyczny</Tag>
                  <span className="brk-mono text-[15px] leading-5 text-text-2">{formatCountdown(downstream.optimisticFailsAtMinute)}</span>
                </div>
                {catalogFails !== null && (
                  <div className="flex flex-col gap-0.5">
                    <Tag tone="text-3" className="leading-3.5">Plan stat.</Tag>
                    <span className="brk-mono text-[15px] leading-5 text-text-2">
                      <s>{catalogFails}m</s>
                      {drift !== null && drift !== 0 && <span className="text-alert"> ({drift > 0 ? '+' : '-'}{Math.abs(drift)}m)</span>}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
      <section className="flex-none border-t border-line px-7 pt-5.5 pb-6.5">
        <Switch variant="neutral" icon="check" meta="[ 28 B ]" component="ResolveConflictButton" disabled={busy} onClick={resolve}>
          Zatwierdź wybrany stan
        </Switch>
      </section>
    </aside>
  )
}
