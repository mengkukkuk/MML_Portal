import { useEffect, useState } from 'react'
import { RouterProvider } from 'react-router-dom'
import { router } from './router/routes.jsx'
import { bootstrapSession } from './lib/sessionBootstrap'
import { useHealthPoll } from './lib/useHealthPoll'
import { useLicenseStore } from './stores/license'
import ActivateLicensePage from './pages/ActivateLicensePage.jsx'
import { AuthSkeleton, ShellSkeleton } from './components/Skeleton/ShellSkeleton.jsx'

// Sign-in screens have no sidebar, so they get the card skeleton, not the app-shell one.
const isAuthPath = () => /\/(login|reset-password)(\/|$)/.test(window.location.pathname)

/**
 * App — gates the first render on the single-flight session bootstrap
 * promise (silent /auth/refresh via HttpOnly cookie). This reproduces
 * Vue's `router.beforeEach` "run once before the first navigation" behavior
 * so a cold load of a protected route with a valid cookie never flashes
 * the login page.
 */
export default function App() {
  const [bootstrapped, setBootstrapped] = useState(false)
  const isBlocked = useLicenseStore((s) => s.isBlocked())

  // Runs during bootstrap too, so the login page can already say whether the
  // backend and its database are reachable.
  useHealthPoll()

  useEffect(() => {
    let cancelled = false
    Promise.all([bootstrapSession(), useLicenseStore.getState().initialize()]).finally(() => {
      if (!cancelled) setBootstrapped(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Rendering null here meant a blank page for however long the bootstrap took — and with the
  // API down that is the full 10s axios timeout, which reads as "the app is broken" rather than
  // "the app is waiting". A skeleton of the layout the user is about to get fills that wait.
  if (!bootstrapped) return isAuthPath() ? <AuthSkeleton /> : <ShellSkeleton />

  // Rendered in place of the router entirely — not a route — so a blocked
  // install can't be navigated away from it via client-side routing. Every
  // gated API call would 402 anyway; this just avoids showing a broken app
  // shell that fails on every request.
  if (isBlocked) {
    return <ActivateLicensePage />
  }

  return <RouterProvider router={router} />
}
