import { useEffect, useRef } from 'react'

// Decorative loops may run only while the artwork itself is on screen.
// An older browser without IntersectionObserver gets a still illustration.
export function useVisibleArt() {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const art = ref.current
    if (!art || typeof IntersectionObserver === 'undefined') return
    let visible = false
    const update = () => art.toggleAttribute('data-visible', visible && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      update()
    })
    observer.observe(art)
    document.addEventListener('visibilitychange', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      observer.disconnect()
    }
  }, [])
  return ref
}
