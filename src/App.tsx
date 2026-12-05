import { useState } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom'

// Placeholders until T12 (src/hq/HQPage.tsx) and T13 (src/field/FieldPage.tsx) land.
function HqPlaceholder() {
  return (
    <main data-testid="route-hq" className="min-h-dvh bg-canvas p-4 text-fg">
      <h1 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-secondary">
        BREAKER // MCZK WARSZAWA
      </h1>
    </main>
  )
}

function FieldPlaceholder() {
  return (
    <main data-testid="route-field" className="min-h-dvh bg-oled p-4 text-fg">
      <h1 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-secondary">
        BREAKER // FIELD TERMINAL
      </h1>
    </main>
  )
}

// Shared with src/__tests__/shell.test.tsx so tests resolve the exact production route table.
// eslint-disable-next-line react-refresh/only-export-components
export const appRoutes: RouteObject[] = [
  { path: '/', element: <Navigate to="/hq" replace /> },
  { path: '/hq', element: <HqPlaceholder /> },
  { path: '/field', element: <FieldPlaceholder /> },
  { path: '*', element: <Navigate to="/hq" replace /> },
]

export default function App() {
  const [router] = useState(() => createBrowserRouter(appRoutes))
  return <RouterProvider router={router} />
}
