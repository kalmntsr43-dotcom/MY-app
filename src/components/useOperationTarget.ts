import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

/** Focus a real operation form after the lazy route has mounted, without writing data. */
export function useOperationTarget(id: string) {
  const { hash, key } = useLocation()
  useEffect(() => {
    if (hash !== '#' + id) return
    const target = document.getElementById(id)
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [hash, key, id])
}
