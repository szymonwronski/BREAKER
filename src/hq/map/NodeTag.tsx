/**
 * BREAKER — map tag (T11, design/README.md §7): a Doto countdown over the facility name and an
 * optional uppercase line, on a translucent map-coloured plate. Main nodes use a 22 px countdown,
 * secondary ones 14 px; the selected node gets the outlined NodeTag of hq-0.
 */

import { Countdown, Tag, cx } from '../../ui/index.ts'
import { PLATE_WIDTH } from './plate.ts'
import type { NodeView, TagView } from './mapModel.ts'

export function NodeTag({ view, tag }: { readonly view: NodeView; readonly tag: TagView }) {
  const { placement } = view
  const main = placement.size === 'main'
  const anchor = placement.tag
  const selected = tag.variant === 'selected'
  // The selected NodeTag clears the hospital ring (hq-0: 54 px right, 20 px up); a plan target's
  // tag clears its brackets (hq-3: 30 px right).
  const dx = selected && view.ring ? anchor.dx + 18 : view.target && anchor.side === 'right' ? Math.max(anchor.dx, 30) : anchor.dx
  const dy = tag.countdown ? anchor.dy : selected && view.ring ? -20 : anchor.dyName
  const big = main && tag.countdown !== null
  const position =
    anchor.side === 'right' ? { left: placement.x + dx } : { right: PLATE_WIDTH - (placement.x + dx), textAlign: 'right' as const }

  return (
    <div
      data-component="NodeTag"
      data-state={selected ? 'selected' : view.state}
      data-node-id={view.id}
      className={cx(
        'pointer-events-none absolute flex flex-col gap-0.5 whitespace-nowrap px-2 py-1 transition-opacity duration-150',
        anchor.side === 'left' ? 'items-end' : 'items-start',
        selected ? 'bg-map/90 outline outline-1 outline-text' : 'bg-map/86',
        view.outOfZone && !selected && 'opacity-35',
      )}
      style={{ ...position, top: placement.y + dy }}
    >
      {tag.countdown && (
        <Countdown
          minutes={null}
          label={tag.countdown.text}
          tone={tag.countdown.tone}
          size={main ? 22 : 14}
          state={tag.countdown.tone}
          className={tag.countdown.faded ? 'opacity-60' : undefined}
        />
      )}
      <span
        className={cx(
          'font-medium leading-4',
          selected || big ? 'text-[13px] text-text' : 'text-[12px] text-text-3',
        )}
      >
        {tag.name}
      </span>
      {tag.line && (
        <Tag tone={selected ? 'text-2' : 'text-3'} className="leading-[14px]">
          {tag.line.text}
          {tag.line.struck && <s>{tag.line.struck}</s>}
        </Tag>
      )}
    </div>
  )
}
