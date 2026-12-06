import { lazy, Suspense, useState } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom'
import { AlertFavicon } from './AlertFavicon.tsx'
import { FieldPage } from './field/FieldPage.tsx'
import { HQPage } from './hq/HQPage.tsx'
import { BrkSprites } from './ui/BrkSprites.tsx'

// Dev-only gallery of the primitives; production builds drop both the route and its chunk.
const LabPage = import.meta.env.DEV ? lazy(() => import('./ui/lab/LabPage.tsx')) : null
const labRoutes: RouteObject[] = LabPage
  ? [{ path: '/lab', element: <Suspense fallback={null}><LabPage /></Suspense> }]
  : []

// Shared with src/__tests__/shell.test.tsx so tests resolve the exact production route table.
// eslint-disable-next-line react-refresh/only-export-components
export const appRoutes: RouteObject[] = [
  { path: '/', element: <Navigate to="/hq" replace /> },
  { path: '/hq', element: <HQPage /> },
  { path: '/field', element: <FieldPage /> },
  { path: '/field/node/:id', element: <FieldPage /> },
  ...labRoutes,
  { path: '*', element: <Navigate to="/hq" replace /> },
]

export default function App() {
  const [router] = useState(() => createBrowserRouter(appRoutes))
  return (
    <>
      <BrkSprites />
      <AlertFavicon />
      <RouterProvider router={router} />
    </>
  )
}
