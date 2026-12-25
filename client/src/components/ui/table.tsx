import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/**
 * shadcn Table (plain HTML). Spec rule 4: header row surface-2 with overline
 * labels, rows separated by a bottom border.
 * Pass `label` when the table can scroll sideways: the wrapper becomes a named,
 * keyboard-focusable region (needed for keyboard scrolling).
 */
function Table({ className, label, ...props }: ComponentProps<'table'> & { label?: string }) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
      {...(label ? { role: 'region', 'aria-label': label, tabIndex: 0 } : {})}
    >
      <table data-slot="table" className={cn('w-full caption-bottom border-collapse text-small', className)} {...props} />
    </div>
  )
}

function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('bg-surface-2', className)} {...props} />
}

function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" className={cn('[&_tr:last-child]:border-0', className)} {...props} />
}

function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn('border-b border-border transition-colors hover:bg-surface-2/60 data-[state=selected]:bg-surface-2', className)}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'h-10 border-b border-border px-4 text-left align-middle text-overline whitespace-nowrap text-subtle-foreground uppercase first:pl-6 last:pr-6 max-sm:first:pl-4 max-sm:last:pr-4',
        className,
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return (
    <td data-slot="table-cell" className={cn('px-4 py-3 align-middle first:pl-6 last:pr-6 max-sm:first:pl-4 max-sm:last:pr-4', className)} {...props} />
  )
}

/** A row header cell (<th scope="row">) styled as a body cell. */
function TableRowHeader({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-row-header"
      scope="row"
      className={cn('px-4 py-3 text-left align-middle font-normal first:pl-6 last:pr-6 max-sm:first:pl-4 max-sm:last:pr-4', className)}
      {...props}
    />
  )
}

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableRowHeader }
