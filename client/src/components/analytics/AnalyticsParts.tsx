import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import type { AnalyticsCell, AnalyticsTable } from '@/lib/analytics-tables'

function CellContent({ cell }: { cell: AnalyticsCell }) {
  if (cell.tone) return <Badge tone={cell.tone}>{cell.text}</Badge>
  return cell.href ? <Link className="text-foreground" to={cell.href}>{cell.text}</Link> : cell.text
}

export function AnalyticsRows({ table }: { table: AnalyticsTable }) {
  return (
    <Table label={table.title}>
      <TableHeader>
        <tr>
          {table.columns.map((column) => <TableHead key={column} scope="col">{column}</TableHead>)}
        </tr>
      </TableHeader>
      <TableBody>
        {table.rows.map(([first, ...rest], index) => (
          <TableRow key={index}>
            <TableRowHeader className="min-w-36 font-medium [overflow-wrap:anywhere]">
              <CellContent cell={first} />
              {first.detail && <span className="block text-caption font-normal text-muted-foreground">{first.detail}</span>}
            </TableRowHeader>
            {rest.map((cell, at) => (
              <TableCell key={at} className="tabular-nums">
                <CellContent cell={cell} />
                {cell.detail && <span className="ml-1.5 text-muted-foreground">{cell.detail}</span>}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function AnalyticsTableCard({ table, description, empty }: { table: AnalyticsTable; description?: ReactNode; empty: string }) {
  const { shown } = table
  return (
    <AnalyticsCard title={table.title} description={description}>
      {table.rows.length ? <AnalyticsRows table={table} /> : <p className="m-0 px-6 max-sm:px-4 py-4 text-small text-muted-foreground">{empty}</p>}
      {shown && shown.total > shown.count && (
        <p className="m-0 border-t border-border px-6 max-sm:px-4 py-2.5 text-caption text-muted-foreground">
          The {shown.count} largest of {shown.total.toLocaleString()}.
        </p>
      )}
    </AnalyticsCard>
  )
}

export function AnalyticsCard({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <TableCard role="region" aria-label={title} className="analytics-section min-w-0">
      <TableCardHeader title={title} description={description} />
      {children}
    </TableCard>
  )
}

export function BarList({ rows }: { rows: { label: string; count: number }[] }) {
  const most = Math.max(1, ...rows.map((row) => row.count))
  return (
    <ul className="m-0 grid list-none gap-2.5 px-6 max-sm:px-4 py-4">
      {rows.map(({ label, count }) => (
        <li key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-3 text-small">
          <span>{label}</span>
          <span aria-hidden="true" className="h-2">
            {count > 0 && <span className="block h-full min-w-1 rounded-r-sm bg-primary" style={{ width: `${(count / most) * 100}%` }} />}
          </span>
          <span className="min-w-6 text-right tabular-nums">{count.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  )
}

export function PairList({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid gap-3 px-6 max-sm:px-4 py-4 text-small">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="m-0 text-right font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
