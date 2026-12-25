import type { ReactNode } from 'react'

export function ConfirmText({ children, effects, unchanged }: { children?: ReactNode; effects?: string[]; unchanged?: ReactNode }) {
  return (
    <div className="grid gap-3 text-body text-muted-foreground">
      {children && (typeof children === 'string' ? <p className="m-0">{children}</p> : <div>{children}</div>)}
      {!!effects?.length && (
        <ul className="m-0 grid list-disc gap-1.5 pl-5">
          {effects.map((effect) => <li key={effect}>{effect}</li>)}
        </ul>
      )}
      {unchanged && <p className="m-0 text-caption">{unchanged}</p>}
    </div>
  )
}
