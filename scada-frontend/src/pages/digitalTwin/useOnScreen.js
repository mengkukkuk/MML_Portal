import { useEffect, useState } from 'react'

/** Whether an element is on screen now. A card off screen asks the server for nothing. */
export default function useOnScreen(ref) {
  const [onScreen, setOnScreen] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1).isIntersecting))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return onScreen
}
