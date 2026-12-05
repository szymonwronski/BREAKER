import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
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
