import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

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

export function DepthIcon({ icon: Icon, kind = 'brand', size = 'metric' }: { icon: LucideIcon; kind?: 'brand' | 'sale' | 'credit' | 'collect' | 'expense' | 'purchase' | 'stock' | 'return' | 'kitchen' | 'menu' | 'products'; size?: 'metric' | 'nav' | 'feature' }) {
  return <span className={`ui-depth-icon ui-depth-icon--${size}`} data-kind={kind} aria-hidden="true"><Icon /></span>
}

export function FeatureTitle({ icon, kind, eyebrow, title, children }: {
  icon: LucideIcon
  kind: 'credit' | 'collect' | 'return' | 'purchase' | 'menu'
  eyebrow: ReactNode
  title: string
  children: ReactNode
}) {
  return <div className="ui-feature-title">
    <DepthIcon icon={icon} kind={kind} size="feature" />
    <div className="min-w-0">
      <p className="ui-page-heading__eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
    </div>
    {kind === 'collect' || kind === 'return' ? <p className="ui-feature-description">{children}</p> :
      <details className="market-tip"><summary>دليل {title}</summary><p>{children}</p></details>}
  </div>
}
