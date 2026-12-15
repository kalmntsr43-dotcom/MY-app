import type { ReactNode } from 'react'

/** Move focus along with the viewport, without changing route state. */
export function SectionJump({ target, children, className = '' }: {
  target: string
  children: ReactNode
  className?: string
}) {
  return <button type="button" aria-controls={target} className={'section-jump ' + className} onClick={() => {
    const destination = document.getElementById(target)
    destination?.focus({ preventScroll: true })
    destination?.scrollIntoView({ block: 'start' })
  }}>{children}</button>
}
