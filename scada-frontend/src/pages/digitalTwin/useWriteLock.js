import { useCallback, useEffect, useState } from 'react'
import { lockExpired } from './setupForm'

/**
 * "Write access: LOCKED / UNLOCKED". An admin unlocks on purpose; it locks again after five
 * idle minutes (every edit counts as activity) and when the tab is left (state is local).
 * A guard against accidents only — the server enforces admin on every write.
 */
export default function useWriteLock({ canEdit }) {
  const [state, setState] = useState({ unlockedAt: null, lastEditAt: null })
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (state.unlockedAt == null) return undefined
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [state.unlockedAt])

  const unlock = useCallback(() => {
    const t = Date.now()
    setNow(t)
    setState({ unlockedAt: t, lastEditAt: null })
  }, [])
  const touch = useCallback(() => {
    const t = Date.now()
    setNow(t)
    setState((s) => (s.unlockedAt == null ? s : { ...s, lastEditAt: t }))
  }, [])
  const lock = useCallback(() => setState({ unlockedAt: null, lastEditAt: null }), [])

  const locked = !canEdit || lockExpired(state.unlockedAt, state.lastEditAt, now)
  return { locked, unlock, touch, lock }
}
