import { lazy, Suspense, useState } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom'
import { BrkSprites } from './ui/BrkSprites.tsx'

// Dev-only gallery of the primitives; production builds drop both the route and its chunk.
const LabPage = import.meta.env.DEV ? lazy(() => import('./ui/lab/LabPage.tsx')) : null
const labRoutes: RouteObject[] = LabPage
  ? [{ path: '/lab', element: <Suspense fallback={null}><LabPage /></Suspense> }]
  : []

// Placeholders until T12 (src/hq/HQPage.tsx) and T13 (src/field/FieldPage.tsx) land.
function HqPlaceholder() {
  return (
    <main data-testid="route-hq" className="min-h-dvh bg-canvas p-4 text-text">
      <h1 className="brk-tag text-[11px] font-medium leading-4 text-text-2">BREAKER // MCZK WARSZAWA</h1>
    </main>
  )
}

function FieldPlaceholder() {
  return (
    <main data-testid="route-field" className="min-h-dvh bg-oled p-4 text-text">
      <h1 className="brk-tag text-[11px] font-medium leading-4 text-text-2">BREAKER // FIELD TERMINAL</h1>
    </main>
  )
}

// Shared with src/__tests__/shell.test.tsx so tests resolve the exact production route table.
// eslint-disable-next-line react-refresh/only-export-components
export const appRoutes: RouteObject[] = [
  { path: '/', element: <Navigate to="/hq" replace /> },
  { path: '/hq', element: <HqPlaceholder /> },
  { path: '/field', element: <FieldPlaceholder /> },
  ...labRoutes,
  { path: '*', element: <Navigate to="/hq" replace /> },
]

export default function App() {
  const [router] = useState(() => createBrowserRouter(appRoutes))
  return (
    <>
      <BrkSprites />
      <RouterProvider router={router} />
    </>
  )
}
