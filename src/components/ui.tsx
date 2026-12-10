import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Surface({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`ui-surface p-4 sm:p-5 ${className}`}>{children}</section>
}

export function PrimaryButton({ type = 'button', className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={`ui-button ui-button-primary ${className}`} {...props}>{children}</button>
}

export function SecondaryButton({ type = 'button', className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={`ui-button ui-button-secondary ${className}`} {...props}>{children}</button>
}

export function PageHeading({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: ReactNode }) {
  return (
    <div className="ui-page-heading">
      <div className="min-w-0">
        {eyebrow && <p className="ui-page-heading__eyebrow">{eyebrow}</p>}
        <h1 className="ui-page-heading__title">{title}</h1>
      </div>
      {action}
    </div>
  )
}
