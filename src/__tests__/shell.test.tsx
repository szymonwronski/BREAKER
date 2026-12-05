import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

const ROOT = resolve(import.meta.dir, '../..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

// DOM globals must exist before React / Testing Library load (RTL registers its own hooks on import),
// so they are imported dynamically at module top level after registration.
GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const router = await import('react-router-dom')
const { appRoutes } = await import('../App.tsx')

afterEach(() => rtl.cleanup())

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

function renderAt(path: string) {
  const memoryRouter = router.createMemoryRouter(appRoutes, { initialEntries: [path] })
  rtl.render(<router.RouterProvider router={memoryRouter} />)
  return memoryRouter
}

describe('route resolution', () => {
  test('/hq renders the HQ cockpit shell', () => {
    const r = renderAt('/hq')
    expect(rtl.screen.getByTestId('route-hq')).toBeTruthy()
    expect(rtl.screen.queryByTestId('route-field')).toBeNull()
    expect(r.state.location.pathname).toBe('/hq')
  })

  test('/field renders the OLED field terminal shell on #000000', () => {
    const r = renderAt('/field')
    const field = rtl.screen.getByTestId('route-field')
    expect(field.className).toContain('bg-oled')
    expect(rtl.screen.queryByTestId('route-hq')).toBeNull()
    expect(r.state.location.pathname).toBe('/field')
  })

  test('/ redirects to /hq', async () => {
    const r = renderAt('/')
    await rtl.screen.findByTestId('route-hq')
    expect(r.state.location.pathname).toBe('/hq')
  })

  test('unknown paths redirect to /hq', async () => {
    const r = renderAt('/does-not-exist')
    await rtl.screen.findByTestId('route-hq')
    expect(r.state.location.pathname).toBe('/hq')
  })
})

describe('offline guards', () => {
  test('shell files contain no outbound http(s) URLs (fonts, tiles, CDNs)', () => {
    for (const file of ['index.html', 'src/index.css', 'src/App.tsx', 'src/main.tsx']) {
      expect({ file, urls: read(file).match(/https?:\/\/[^\s'")]+/g) }).toEqual({ file, urls: null })
    }
    // vite.config.ts only carries the docs link comment.
    const configUrls = read('vite.config.ts').match(/https?:\/\/[^\s'")]+/g) ?? []
    expect(configUrls.every((u) => u.startsWith('https://vitejs.dev/config'))).toBe(true)
  })

  test('index.css defines DESIGN.md tokens and imports Tailwind v4', () => {
    const css = read('src/index.css')
    expect(css).toContain("@import 'tailwindcss'")
    const tokens: Record<string, string> = {
      '--bg-canvas': '#05070A',
      '--bg-field-oled': '#000000',
      '--bg-panel': '#0B0F14',
      '--border-hairline': '#1E293B',
      '--sig-nominal': '#10B981',
      '--sig-backup': '#F59E0B',
      '--sig-critical': '#EF4444',
      '--sig-rescued': '#38BDF8',
      '--sig-conflict': '#E879F9',
      '--map-vistula': '#0C192C',
    }
    for (const [name, value] of Object.entries(tokens)) {
      expect(css).toContain(`${name}: ${value};`)
    }
  })
})

describe('PWA production build', () => {
  test(
    'generates sw.js precaching .geojson assets with SPA navigate fallback',
    async () => {
      const work = mkdtempSync(join(tmpdir(), 'breaker-t01-'))
      const publicDir = join(work, 'public')
      const outDir = join(work, 'dist')
      // With a non-default publicDir, pwaAssets writes generated icons next to public/favicon.svg; undo that.
      const repoPublic = join(ROOT, 'public')
      const publicBefore = new Set(readdirSync(repoPublic))
      try {
        // public/warsaw.geojson is owned by T07; prove the glob with a fixture instead.
        mkdirSync(publicDir)
        writeFileSync(join(publicDir, 'fixture.geojson'), '{"type":"FeatureCollection","features":[]}')
        writeFileSync(join(publicDir, 'favicon.svg'), read('public/favicon.svg'))

        const { build } = await import('vite')
        await build({
          root: ROOT,
          configFile: join(ROOT, 'vite.config.ts'),
          publicDir,
          logLevel: 'silent',
          build: { outDir, emptyOutDir: true },
        })

        const swPath = join(outDir, 'sw.js')
        expect(existsSync(swPath)).toBe(true)
        const sw = readFileSync(swPath, 'utf8')
        expect(sw).toContain('fixture.geojson')
        expect(sw).toContain('index.html')
        expect(sw).toContain('NavigationRoute')
      } finally {
        rmSync(work, { recursive: true, force: true })
        for (const f of readdirSync(repoPublic)) {
          if (!publicBefore.has(f)) rmSync(join(repoPublic, f), { force: true })
        }
      }
    },
    60_000,
  )
})
