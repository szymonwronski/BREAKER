import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

const ROOT = resolve(import.meta.dir, '../..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

// DOM globals must exist before React / Testing Library load (RTL registers its own hooks on import),
// so they are imported dynamically at module top level after registration.
if (!GlobalRegistrator.isRegistered) {
  GlobalRegistrator.register({ url: 'http://localhost/' })
}
const rtl = await import('@testing-library/react')
const router = await import('react-router-dom')
const { appRoutes } = await import('../App.tsx')
const { BreakerSyncProvider } = await import('../sync/BreakerSyncProvider.tsx')
const { createMemoryBreakerSync } = await import('../sync/memoryBreakerSync.ts')
const { roleForPath } = await import('../sync/createBreakerSync.ts')
const { AlertFavicon } = await import('../AlertFavicon.tsx')
const { DEMO_EVENT_1_GPZ_DOWN } = await import('../../contracts/index.ts')

beforeAll(() => {
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost/' })
  }
})

afterEach(() => rtl.cleanup())

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) {
    await GlobalRegistrator.unregister()
  }
})

function renderAt(path: string) {
  const memoryRouter = router.createMemoryRouter(appRoutes, { initialEntries: [path] })
  // The pages read useBreakerSync(); an empty in-memory log keeps these tests off IndexedDB and the network.
  const implementation = createMemoryBreakerSync({ role: roleForPath(path) })
  const view = rtl.render(
    <BreakerSyncProvider implementation={implementation}>
      <router.RouterProvider router={memoryRouter} />
    </BreakerSyncProvider>,
  )
  return { router: memoryRouter, ...rtl.within(view.container), container: view.container }
}

describe('route resolution', () => {
  test('/hq renders the HQ cockpit shell with real WarsawMap', () => {
    const view = renderAt('/hq')
    expect(view.getByTestId('route-hq')).toBeTruthy()
    expect(view.container.querySelector('[data-component="WarsawMap"]')).toBeTruthy()
    expect(view.queryByTestId('route-field')).toBeNull()
    expect(view.router.state.location.pathname).toBe('/hq')
  })

  test('/field renders the real OLED FieldPage on #000000', () => {
    const view = renderAt('/field')
    const field = view.getByTestId('route-field')
    expect(field.className).toContain('bg-oled')
    expect(view.container.querySelector('[data-component="FacilityList"]')).toBeTruthy()
    expect(view.queryByTestId('route-hq')).toBeNull()
    expect(view.router.state.location.pathname).toBe('/field')
  })

  test('/field/node/:id renders the 2-tap ReportSheet for that node', () => {
    const view = renderAt('/field/node/pompownia-praga')
    expect(view.getByTestId('route-field')).toBeTruthy()
    expect(view.container.querySelector('[data-component="ReportSheet"]')).toBeTruthy()
    expect(view.router.state.location.pathname).toBe('/field/node/pompownia-praga')
  })

  test('/ redirects to /hq', async () => {
    const view = renderAt('/')
    await view.findByTestId('route-hq')
    expect(view.router.state.location.pathname).toBe('/hq')
  })

  test('unknown paths redirect to /hq', async () => {
    const view = renderAt('/does-not-exist')
    await view.findByTestId('route-hq')
    expect(view.router.state.location.pathname).toBe('/hq')
  })
})

describe('offline guards', () => {
  test('shell files contain no outbound http(s) URLs (fonts, tiles, CDNs)', () => {
    const files = ['index.html', 'src/index.css', 'src/styles/brk-tokens.css', 'src/App.tsx', 'src/main.tsx']
    for (const file of files) {
      expect({ file, urls: read(file).match(/https?:\/\/[^\s'")]+/g) }).toEqual({ file, urls: null })
    }
    // vite.config.ts only carries the docs link comment.
    const configUrls = read('vite.config.ts').match(/https?:\/\/[^\s'")]+/g) ?? []
    expect(configUrls.every((u) => u.startsWith('https://vitejs.dev/config'))).toBe(true)
  })

  test('index.css imports Tailwind v4, the bundled font weights and the locked tokens', () => {
    const css = read('src/index.css')
    expect(css).toContain("@import 'tailwindcss'")
    expect(css).toContain("@import './styles/brk-tokens.css'")
    const weights = ['doto/700', 'doto/900', 'geist/400', 'geist/500', 'geist/600', 'geist-mono/400', 'geist-mono/500']
    for (const weight of weights) expect(css).toContain(`@import '@fontsource/${weight}.css'`)
  })

  test('brk-tokens.css carries every design/tokens.css value and rule unchanged', () => {
    const normalize = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
    const design = normalize(read('design/tokens.css'))
    const copy = normalize(read('src/styles/brk-tokens.css'))

    const declarations = design.match(/--[\w*-]+: ?[^;{}]+;/g) ?? []
    expect(declarations.length).toBeGreaterThan(40)
    expect(declarations.filter((d) => !copy.includes(d))).toEqual([])

    // Every .brk-* / base rule (everything after the :root block) is present verbatim.
    const rules = design.slice(design.indexOf('*, *::before')).match(/[^{}]+\{[^{}]*\}/g) ?? []
    expect(rules.length).toBeGreaterThan(20)
    expect(rules.map((r) => r.trim()).filter((r) => !copy.includes(r))).toEqual([])
    expect(copy).not.toContain('@import')
  })
})

describe('tab icon', () => {
  test('turns to the alert variant while a cascade is forecast and back after the reset', async () => {
    document.head.insertAdjacentHTML('beforeend', '<link rel="icon" href="/icons/favicon.svg" id="brk-favicon">')
    const link = document.getElementById('brk-favicon')!
    try {
      const sync = createMemoryBreakerSync({ role: 'HQ' })
      rtl.render(
        <BreakerSyncProvider implementation={sync}>
          <AlertFavicon />
        </BreakerSyncProvider>,
      )
      expect(link.getAttribute('href')).toBe('/icons/favicon.svg')

      await rtl.act(async () => {
        await sync.store.actions.ingestEvents([DEMO_EVENT_1_GPZ_DOWN], 'LOCAL_ORIGIN')
      })
      expect(link.getAttribute('href')).toBe('/icons/favicon-alert.svg')

      await rtl.act(async () => {
        await sync.store.actions.resetDemo()
      })
      expect(link.getAttribute('href')).toBe('/icons/favicon.svg')
    } finally {
      link.remove()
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
      try {
        // public/warsaw.geojson is owned by T07; prove the glob with a fixture instead.
        mkdirSync(publicDir)
        writeFileSync(join(publicDir, 'fixture.geojson'), '{"type":"FeatureCollection","features":[]}')
        cpSync(join(ROOT, 'public/icons'), join(publicDir, 'icons'), { recursive: true })

        // A real production build in its own process: here bun test sets NODE_ENV=test (Vite would then keep
        // dev-only code) and happy-dom replaces the global URL, which the service worker minifier needs.
        const options = {
          root: ROOT,
          configFile: join(ROOT, 'vite.config.ts'),
          publicDir,
          logLevel: 'silent',
          build: { outDir, emptyOutDir: true },
        }
        const child = Bun.spawn({
          cmd: [process.execPath, '-e', "await (await import('vite')).build(JSON.parse(process.env.BUILD_OPTIONS))"],
          cwd: ROOT,
          env: { ...process.env, NODE_ENV: 'production', BUILD_OPTIONS: JSON.stringify(options) },
          stdout: 'ignore',
          stderr: 'pipe',
        })
        const stderr = await new Response(child.stderr).text()
        expect({ exit: await child.exited, stderr: child.exitCode === 0 ? '' : stderr }).toEqual({ exit: 0, stderr: '' })

        const swPath = join(outDir, 'sw.js')
        expect(existsSync(swPath)).toBe(true)
        const sw = readFileSync(swPath, 'utf8')
        expect(sw).toContain('fixture.geojson')
        expect(sw).toContain('index.html')
        expect(sw).toContain('NavigationRoute')

        // App icons: the hand-made set from design/assets/app-icons, linked, in the manifest and precached.
        const html = readFileSync(join(outDir, 'index.html'), 'utf8')
        expect(html).toContain('<link rel="icon" href="/icons/favicon.ico" sizes="48x48"')
        expect(html).toContain('<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml" id="brk-favicon"')
        expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"')
        expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"')
        const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.webmanifest'), 'utf8')) as {
          theme_color: string
          icons: { src: string; purpose?: string }[]
        }
        expect(manifest.theme_color).toBe('#0b0b0a')
        expect(manifest.icons.map((i) => `${i.src} ${i.purpose ?? ''}`.trim())).toEqual([
          '/icons/icon-192.png any',
          '/icons/icon-512.png any',
          '/icons/icon-maskable-512.png maskable',
          '/icons/favicon.svg',
        ])
        for (const icon of ['favicon.ico', 'favicon.svg', 'favicon-alert.svg', 'apple-touch-icon.png', 'icon-512.png']) {
          expect(existsSync(join(outDir, 'icons', icon))).toBe(true)
          expect(sw).toContain(`icons/${icon}`)
        }

        // Offline fonts: bundled, precached, and nothing points at Google Fonts.
        const built = readdirSync(outDir, { recursive: true }).map(String)
        const lab = built.filter((f) => f.endsWith('.js') && readFileSync(join(outDir, f), 'utf8').includes('route-lab'))
        expect(lab).toEqual([])
        const leaks = built
          .filter((f) => /\.(css|js|html|json|webmanifest)$/.test(f))
          .filter((f) => /fonts\.(googleapis|gstatic)/.test(readFileSync(join(outDir, f), 'utf8')))
        expect(leaks).toEqual([])
        const css = built
          .filter((f) => f.endsWith('.css'))
          .map((f) => readFileSync(join(outDir, f), 'utf8'))
          .join('\n')
        const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? []
        // Small subsets are inlined as data: URLs, larger ones are emitted files; both are local.
        const urls = faces.flatMap((face) => [...face.matchAll(/url\(["']?([^"')]+)/g)].map((m) => m[1]!))
        expect(urls.filter((u) => !u.startsWith('data:') && !u.startsWith('/assets/'))).toEqual([])
        for (const url of urls.filter((u) => u.endsWith('.woff2'))) expect(sw).toContain(url.slice(1))
        // Every family and weight the design uses has a latin-ext face (Polish diacritics) in woff2.
        const wanted = ['Doto 700', 'Doto 900', 'Geist 400', 'Geist 500', 'Geist 600', 'Geist Mono 400', 'Geist Mono 500']
        const latinExt = faces
          .filter((face) => /unicode-range:\s*U\+0?100-/i.test(face) && /font\/woff2|\.woff2/.test(face))
          .map((face) => {
            const family = /font-family:\s*["']?([^;"']+)/.exec(face)![1]!
            return `${family} ${/font-weight:\s*(\d+)/.exec(face)![1]!}`
          })
        expect(latinExt.sort()).toEqual(wanted.sort())
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
    60_000,
  )
})
