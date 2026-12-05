import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { StrictMode } from 'react'
import { WARSAW_MCZK_INSTANCE } from '../../../contracts/index.ts'
import { SPRITE_MARKUP } from '../sprites.ts'

const ROOT = resolve(import.meta.dir, '../../..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

// DOM globals must exist before React / Testing Library load (AGENTS.md §8).
// Queries go through the render container, not `screen`, which binds to whichever file imported RTL first.
GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const ui = await import('../index.ts')

afterEach(() => rtl.cleanup())

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)]

function one(root: ParentNode, selector: string): HTMLElement {
  const found = all(root, selector)
  expect({ selector, matches: found.length }).toEqual({ selector, matches: 1 })
  return found[0]!
}

const spriteIds = (markup: string) => [...markup.matchAll(/<(?:symbol|pattern) id="([^"]+)"/g)].map((m) => m[1]!)
const geometry = (markup: string) => [...markup.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]!)
const hrefOf = (root: Element) => root.querySelector('use')?.getAttribute('href')

describe('sprite library', () => {
  const design = read('design/assets/silhouettes-and-patterns.svg')

  test('inline sprites carry every symbol and pattern of the design asset, with identical geometry', () => {
    expect(spriteIds(design)).toHaveLength(54)
    expect(spriteIds(SPRITE_MARKUP)).toEqual(spriteIds(design))
    expect(geometry(SPRITE_MARKUP)).toEqual(geometry(design))
  })

  test('BrkSprites mounts them without display:none', () => {
    const { container } = rtl.render(<ui.BrkSprites />)
    const root = one(container, '[data-component="BrkSprites"]')
    expect(root.getAttribute('data-state')).toBe('mounted')
    expect(root.getAttribute('style') ?? '').not.toContain('display')
    expect(all(root, 'symbol')).toHaveLength(49)
    expect(all(root, 'pattern')).toHaveLength(5)
  })
})

describe('Shape', () => {
  const colour = { nominal: 'text-text-3', buffer: 'text-alert', down: 'text-alert', rescued: 'text-rescue', conflict: 'text-text' }

  test('all 25 kind/state pairs reference an existing sprite and take the state colour', () => {
    const ids = new Set(spriteIds(SPRITE_MARKUP))
    let count = 0
    for (const kind of ui.SHAPE_KINDS) {
      for (const state of ui.SHAPE_STATES) {
        const { container, unmount } = rtl.render(<ui.Shape kind={kind} state={state} />)
        const root = one(container, '[data-component="Shape"]')
        expect(root.getAttribute('data-state')).toBe(state)
        expect(root.getAttribute('data-kind')).toBe(kind)
        expect(root.getAttribute('width')).toBe('33')
        expect(root.getAttribute('class')!.split(' ')).toContain(colour[state])
        expect(ids.has(hrefOf(root)!.slice(1))).toBe(true)
        unmount()
        count += 1
      }
    }
    expect(count).toBe(25)
  })

  test('secondary size, design name override and accessible label', () => {
    const { container } = rtl.render(<ui.Shape kind="tri" state="down" size={22} component="NodeMarker" label="LTE" />)
    const root = one(container, '[data-component="NodeMarker"]')
    expect(root.getAttribute('height')).toBe('22')
    expect(root.getAttribute('role')).toBe('img')
    expect(root.getAttribute('aria-label')).toBe('LTE')
    expect(root.getAttribute('aria-hidden')).toBeNull()
  })

  test('shapeKindFor covers every Warsaw node; only backup sources have no shape', () => {
    for (const node of WARSAW_MCZK_INSTANCE.nodes) {
      expect({ id: node.id, drawn: ui.shapeKindFor(node.silhouette) !== null }).toEqual({
        id: node.id,
        drawn: node.type !== 'BACKUP_SOURCE',
      })
    }
  })
})

describe('Switch', () => {
  test('carries design name, variant, brackets, icon and meta; clicks through', () => {
    let clicks = 0
    const { container } = rtl.render(
      <ui.Switch variant="commit" icon="arrow" meta="[ 56 B ]" component="DispatchButton" onClick={() => (clicks += 1)}>
        Zadysponuj zasoby
      </ui.Switch>,
    )
    const button = one(container, '[data-component="DispatchButton"]')
    expect(button.getAttribute('data-state')).toBe('default')
    expect(button.getAttribute('data-variant')).toBe('commit')
    expect(button.getAttribute('type')).toBe('button')
    expect(button.className).toContain('brk-switch--commit')
    expect(button.className).toContain('brk-brackets')
    expect(button.textContent).toBe('Zadysponuj zasoby[ 56 B ]')
    expect(hrefOf(button)).toBe('#brk-icon-arrow')
    rtl.fireEvent.click(button)
    expect(clicks).toBe(1)
  })

  test('disabled switch reports it and ignores clicks; each variant has its class', () => {
    let clicks = 0
    const { container } = rtl.render(
      <ui.Switch variant="neutral" disabled onClick={() => (clicks += 1)}>
        Zatwierdź
      </ui.Switch>,
    )
    const button = one(container, '[data-component="Switch"]')
    expect(button.getAttribute('data-state')).toBe('disabled')
    rtl.fireEvent.click(button)
    expect(clicks).toBe(0)
    for (const variant of ['alert', 'neutral', 'commit'] as const) {
      const view = rtl.render(<ui.Switch variant={variant}>x</ui.Switch>)
      expect(one(view.container, '[data-variant]').className).toContain(`brk-switch--${variant}`)
      view.unmount()
    }
  })

  test('large size is the 64 px centred field switch', () => {
    const { container } = rtl.render(
      <ui.Switch variant="commit" size="lg">
        Potwierdź podpięcie · 28 B
      </ui.Switch>,
    )
    expect(one(container, '[data-component="Switch"]').className).toContain('h-16 justify-center')
  })
})

describe('Runway', () => {
  const counts = (props: Parameters<typeof ui.runwayCells>[0]) => {
    const { container, unmount } = rtl.render(<ui.Runway {...props} />)
    const bar = one(container, '[data-component="Runway"]')
    const result = {
      cells: bar.children.length,
      on: all(bar, 'span[data-on]').length,
      margin: all(bar, 'span[data-margin]').length,
      blackout: all(bar, 'span[data-blackout]').length,
    }
    unmount()
    return result
  }

  test('lights ceil(minutes / 10) of 24 cells, clamped to the 4 h axis', () => {
    const cases: Array<[number | null, number]> = [
      [null, 0], [-5, 0], [0, 0], [1, 1], [18, 2], [55, 6], [65, 7], [82, 9], [108, 11], [113, 12], [240, 24], [300, 24],
    ]
    for (const [minutes, on] of cases) {
      expect({ minutes, ...counts({ minutes }) }).toEqual({ minutes, cells: 24, on, margin: 0, blackout: 0 })
    }
  })

  test('marginFrom splits the lit span into ETA and margin (hq-3)', () => {
    expect(counts({ minutes: 47, marginFrom: 14 })).toEqual({ cells: 24, on: 2, margin: 3, blackout: 0 })
    expect(counts({ minutes: 82, marginFrom: 19 })).toEqual({ cells: 24, on: 2, margin: 7, blackout: 0 })
  })

  test('blackoutFrom stripes the rest of the axis (hq-1 timeline)', () => {
    expect(ui.runwayCells({ minutes: 0, blackoutFrom: 82 })).toEqual([...Array(8).fill('off'), ...Array(16).fill('blackout')])
    expect(counts({ minutes: 240, blackoutFrom: 82 })).toEqual({ cells: 24, on: 8, margin: 0, blackout: 16 })
  })

  test('variant is the data-state and the rescue class', () => {
    const { container } = rtl.render(<ui.Runway minutes={14} variant="rescue" label="ETA 14 min" />)
    const bar = one(container, '[data-component="Runway"]')
    expect(bar.getAttribute('data-state')).toBe('rescue')
    expect(bar.className).toContain('brk-runway--rescue')
    expect(bar.getAttribute('aria-label')).toBe('ETA 14 min')
  })
})

describe('HospitalDualRing', () => {
  const lit = (inner: number, outer: number, variant?: 'alert' | 'rescue') => {
    const { container, unmount } = rtl.render(<ui.HospitalDualRing innerMinutes={inner} outerMinutes={outer} variant={variant} />)
    const result = {
      inner: all(container, 'rect[data-ring="inner"]').length,
      outer: all(container, 'rect[data-ring="outer"]').length,
      innerLit: all(container, 'rect[data-ring="inner"][data-on]').length,
      outerLit: all(container, 'rect[data-ring="outer"][data-on]').length,
      outerFill: container.querySelector('rect[data-ring="outer"][data-on]')?.getAttribute('class'),
      innerFill: container.querySelector('rect[data-ring="inner"][data-on]')?.getAttribute('class'),
    }
    unmount()
    return result
  }

  test('lights both 24-cell rings as drawn in hq-1, hq-3 and hq-5', () => {
    const rings = { inner: 24, outer: 24 }
    expect(lit(240, 65)).toEqual({ ...rings, innerLit: 24, outerLit: 7, outerFill: 'fill-alert', innerFill: 'fill-text-2' })
    expect(lit(240, 47)).toMatchObject({ outerLit: 5 })
    expect(lit(240, 240, 'rescue')).toMatchObject({ outerLit: 24, outerFill: 'fill-rescue', innerFill: 'fill-text-2' })
    expect(lit(150, 0)).toMatchObject({ innerLit: 15, outerLit: 0 })
  })

  test('cells start at 12 o’clock and run clockwise; centre content is kept', () => {
    const { container } = rtl.render(
      <ui.HospitalDualRing innerMinutes={10} outerMinutes={10}>
        <ui.Shape kind="square" state="buffer" />
      </ui.HospitalDualRing>,
    )
    const first = (ring: string) => {
      const cell = container.querySelector(`rect[data-ring="${ring}"][data-on]`)!
      return [cell.getAttribute('x'), cell.getAttribute('y')]
    }
    expect(first('inner')).toEqual(['42', '16'])
    expect(first('outer')).toEqual(['42', '7'])
    expect(one(container, '[data-component="HospitalDualRing"]').getAttribute('data-state')).toBe('alert')
    expect(one(container, '[data-component="Shape"]').getAttribute('data-state')).toBe('buffer')
  })
})

describe('text and surface primitives', () => {
  test('Countdown renders Doto with the copy and line heights of the screens', () => {
    const { container } = rtl.render(<ui.Countdown minutes={18} size={22} />)
    const countdown = one(container, '[data-component="Countdown"]')
    expect(countdown.textContent).toBe('T+18m')
    expect(countdown.className).toContain('brk-countdown')
    expect(countdown.getAttribute('data-state')).toBe('alert')
    expect(countdown.style.fontSize).toBe('22px')
    expect([null, 0, 0.4, 82].map(ui.formatCountdown)).toEqual(['6h+', 'T+0', 'T+0', 'T+82m'])
    const never = rtl.render(<ui.Countdown minutes={null} />)
    expect(one(never.container, '[data-component="Countdown"]').textContent).toBe('6h+')
    expect(one(never.container, '[data-component="Countdown"]').getAttribute('data-state')).toBe('none')
    for (const [size, lineHeight] of [[14, '16px'], [22, '24px'], [32, '36px'], [44, '48px']] as const) {
      const view = rtl.render(<ui.Countdown minutes={5} size={size} />)
      expect(one(view.container, '[data-component="Countdown"]').style.lineHeight).toBe(lineHeight)
      view.unmount()
    }
  })

  test('Shape tone replaces the state colour instead of competing with it', () => {
    const { container } = rtl.render(<ui.Shape kind="diamond" state="nominal" tone="text-2" />)
    const classes = one(container, '[data-component="Shape"]').getAttribute('class')!.split(' ')
    expect(classes).toContain('text-text-2')
    expect(classes).not.toContain('text-text-3')
  })

  test('every primitive root has data-component and data-state, and takes a design name', () => {
    const { container } = rtl.render(
      <>
        <ui.Brackets tone="alert">a</ui.Brackets>
        <ui.Tag tone="rescue" outline>[ OR ]</ui.Tag>
        <ui.Panel as="aside" component="Rail">b</ui.Panel>
        <ui.Card brackets="text" component="NodeInspector" state="selected">c</ui.Card>
        <ui.Kbd>⇧R</ui.Kbd>
        {ui.SHAPE_STATES.map((state) => (
          <ui.StatusBadge key={state} state={state}>{state}</ui.StatusBadge>
        ))}
      </>,
    )
    const roots = all(container, '[data-component]').filter((el) => el.getAttribute('data-component') !== 'PixelIcon')
    expect(roots.map((el) => `${el.getAttribute('data-component')}:${el.getAttribute('data-state')}`)).toEqual([
      'Brackets:alert',
      'Tag:rescue',
      'Rail:default',
      'NodeInspector:selected',
      'Kbd:default',
      ...ui.SHAPE_STATES.map((state) => `StatusBadge:${state}`),
    ])
    expect(one(container, '[data-component="Rail"]').tagName).toBe('ASIDE')
    expect(one(container, '[data-component="NodeInspector"]').className).toContain('brk-brackets')
    expect(one(container, '[data-component="StatusBadge"][data-state="down"]').className).toContain('bg-alert')
  })
})

describe('ModalShell', () => {
  const open = () => {
    const calls = { close: 0 }
    const view = rtl.render(
      <ui.ModalShell title="Odbiór offline // QR · radio" meta="[ BEZ SIECI ]" component="AirGapIngestModal" state="scanning" onClose={() => (calls.close += 1)}>
        <button type="button">inside</button>
      </ui.ModalShell>,
    )
    return { calls, ...view }
  }

  test('is a labelled dialog inside an open scrim', () => {
    const { container } = open()
    expect(one(container, '[data-component="ModalScrim"]').getAttribute('data-state')).toBe('open')
    const dialog = one(container, '[data-component="AirGapIngestModal"]')
    expect(dialog.getAttribute('data-state')).toBe('scanning')
    expect(dialog.getAttribute('role')).toBe('dialog')
    const titleId = dialog.getAttribute('aria-labelledby')!
    expect(container.querySelector(`[id="${titleId}"]`)?.textContent).toBe('Odbiór offline // QR · radio')
  })

  test('moves focus into the dialog and returns it to the opener on close', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const { container, unmount } = open()
    expect(document.activeElement).toBe(one(container, '[data-component="AirGapIngestModal"]'))
    unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  test('leaves focus on a child that took it, also under StrictMode', () => {
    const { container } = rtl.render(
      <StrictMode>
        <ui.ModalShell title="Import" onClose={() => {}}>
          <input aria-label="Kod" />
        </ui.ModalShell>
      </StrictMode>,
    )
    const dialog = one(container, '[data-component="ModalShell"]')
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  test('close button is 36 px on HQ and a 48 px touch target on /field', () => {
    for (const [closeSize, size] of [['md', 'size-9'], ['lg', 'size-12']] as const) {
      const view = rtl.render(
        <ui.ModalShell title="x" closeSize={closeSize} onClose={() => {}}>
          y
        </ui.ModalShell>,
      )
      expect(one(view.container, '[data-component="ModalClose"]').className.split(' ')).toContain(size)
      view.unmount()
    }
  })

  test('keeps Tab and Shift+Tab inside the dialog', () => {
    const { container } = open()
    const close = one(container, '[data-component="ModalClose"]')
    const inside = all(container, 'button').find((b) => b.textContent === 'inside')!
    inside.focus()
    rtl.fireEvent.keyDown(inside, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    rtl.fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(inside)
  })

  test('ignores an Escape that a child already handled', () => {
    let closed = 0
    const { container } = rtl.render(
      <ui.ModalShell title="x" onClose={() => (closed += 1)}>
        <input aria-label="Kod" onKeyDown={(event) => event.preventDefault()} />
      </ui.ModalShell>,
    )
    rtl.fireEvent.keyDown(one(container, 'input'), { key: 'Escape' })
    expect(closed).toBe(0)
  })

  test('closes on the button, the scrim and Escape, not on clicks inside', () => {
    const { container, calls, unmount } = open()
    rtl.fireEvent.click(one(container, '[data-component="AirGapIngestModal"]'))
    rtl.fireEvent.keyDown(document, { key: 'Enter' })
    expect(calls.close).toBe(0)
    rtl.fireEvent.click(one(container, '[data-component="ModalClose"]'))
    rtl.fireEvent.click(one(container, '[data-component="ModalScrim"]'))
    rtl.fireEvent.keyDown(document, { key: 'Escape' })
    expect(calls.close).toBe(3)
    unmount()
    rtl.fireEvent.keyDown(document, { key: 'Escape' })
    expect(calls.close).toBe(3)
  })
})

describe('/lab gallery', () => {
  test('shows every primitive, the 25 shape states and every icon, and opens the modal', async () => {
    const { default: LabPage } = await import('../lab/LabPage.tsx')
    const { container } = rtl.render(<LabPage />)
    one(container, '[data-testid="route-lab"]')
    expect(all(container, '[data-component="Shape"].size-11')).toHaveLength(25)
    expect(all(container, '[data-component="PixelIcon"]').length).toBeGreaterThanOrEqual(ui.ICON_NAMES.length)
    for (const name of ['SimulateNodeFailureButton', 'ResolveConflictButton', 'DispatchButton', 'ConfirmHookupButton']) {
      one(container, `[data-component="${name}"]`)
    }
    for (const name of ['Runway', 'HospitalDualRing', 'Countdown', 'StatusBadge', 'Brackets', 'Tag', 'Kbd', 'Panel', 'Card']) {
      expect({ name, shown: all(container, `[data-component="${name}"]`).length > 0 }).toEqual({ name, shown: true })
    }
    expect(all(container, '[data-component="ModalScrim"]')).toHaveLength(0)
    rtl.fireEvent.click([...all(container, 'button')].find((b) => b.textContent === 'Otwórz modal')!)
    one(container, '[data-component="ModalShell"]')
  })
})

describe('PixelIcon', () => {
  test('names are exactly the brk-icon-* sprites', () => {
    const inLibrary = spriteIds(SPRITE_MARKUP)
      .filter((id) => id.startsWith('brk-icon-'))
      .map((id) => id.slice('brk-icon-'.length))
    expect<string[]>([...ui.ICON_NAMES].sort()).toEqual(inLibrary.sort())
  })

  test('renders a decorative <use> of the named icon', () => {
    const { container } = rtl.render(<ui.PixelIcon name="bolt" size={16} />)
    const root = one(container, '[data-component="PixelIcon"]')
    expect(root.getAttribute('data-state')).toBe('default')
    expect(root.getAttribute('width')).toBe('16')
    expect(root.getAttribute('aria-hidden')).toBe('true')
    expect(hrefOf(root)).toBe('#brk-icon-bolt')
  })
})
