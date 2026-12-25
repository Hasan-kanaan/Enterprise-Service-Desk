import type { ReactNode } from 'react'

export function FormField({ label, htmlFor, error, children }: { label: ReactNode; htmlFor: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={htmlFor} className="text-label">{label}</label>
      {children}
      <span id={`${htmlFor}-error`} aria-live="polite" className="public-auth-feedback text-caption text-danger empty:hidden">{error}</span>
    </div>
  )
}
