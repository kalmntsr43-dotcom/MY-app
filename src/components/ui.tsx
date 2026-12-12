import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Surface({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`ui-surface min-w-0 p-4 sm:p-5 ${className}`}>{children}</section>
}

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean
  busyLabel?: string
}

function ActionButton({ variant, type = 'button', className = '', children, busy = false, busyLabel = 'جارٍ الحفظ…', disabled, ...props }: ActionButtonProps & { variant: 'primary' | 'secondary' }) {
  return (
    <button {...props} type={type} className={`ui-button ui-button-${variant} ${className}`} disabled={disabled || busy} aria-busy={busy || props['aria-busy']}>
      {busy ? <><span className="ui-button-spinner" aria-hidden="true" />{busyLabel}</> : children}
    </button>
  )
}

export function PrimaryButton(props: ActionButtonProps) {
  return <ActionButton {...props} variant="primary" />
}

export function SecondaryButton(props: ActionButtonProps) {
  return <ActionButton {...props} variant="secondary" />
}

export function PageHeading({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: ReactNode }) {
  return (
    <div className="ui-page-heading">
      <div className="min-w-0">
        {eyebrow && <p className="ui-page-heading__eyebrow">{eyebrow}</p>}
        <h1 className="ui-page-heading__title break-words">{title}</h1>
      </div>
      {action}
    </div>
  )
}
