import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Surface({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-[28px] border border-emerald-900/[0.07] bg-white/95 shadow-[0_12px_32px_rgba(6,78,59,0.06)] dark:border-white/[0.07] dark:bg-[#102a20]/95 ${className}`}
    >
      {children}
    </section>
  )
}

export function PrimaryButton({
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-900 px-5 font-bold text-white shadow-[0_8px_20px_rgba(6,78,59,0.16)] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-emerald-700 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function SecondaryButton({
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-emerald-900/10 bg-white px-4 font-bold text-emerald-950 transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:bg-white/[0.05] dark:text-amber-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function PageHeading({
  eyebrow,
  title,
  action,
}: {
  eyebrow?: string
  title: string
  action?: ReactNode
}) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        {eyebrow && (
          <p className="mb-1 text-xs font-bold tracking-wide text-amber-700 dark:text-amber-300">
            {eyebrow}
          </p>
        )}
        <h1 className="text-[28px] leading-tight font-black text-emerald-950 md:text-[32px] dark:text-amber-50">
          {title}
        </h1>
      </div>
      {action}
    </div>
  )
}
