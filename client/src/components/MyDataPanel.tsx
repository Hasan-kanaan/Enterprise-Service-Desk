import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { DetailCard } from './patterns/DetailCard'
import { MyExports } from './DataExports'
import { getApiErrorMessage } from '@/services/api'
import { requestExport, type ExportKind } from '@/services/privacy.service'
import { Button } from '@/components/ui/button'

export function MyDataPanel() {
  return (
    <DetailCard title="Your data" titleId="my-data-heading">
      <p className="m-0 max-w-[64ch] text-small text-muted-foreground">
        Download a copy of what the service desk holds about you. It is prepared in the background, and you can
        download the file for 24 hours. See the{' '}
        <Link to="/privacy" className="text-primary underline underline-offset-4">privacy notice</Link> for how long data is
        kept and who to contact.
      </p>
      <ExportButton kind="MY_DATA" label="Download my data" />
      <p className="m-0 text-caption text-muted-foreground">You can ask for one copy a day.</p>
    </DetailCard>
  )
}

type OwnExport = Extract<ExportKind, 'MY_DATA' | 'MY_WORK'>

export function ExportButton({ kind, label }: { kind: OwnExport; label: string }) {
  const [started, setStarted] = useState(0)
  return (
    <div className="grid justify-items-start gap-3.5">
      <StartExportButton kind={kind} label={label} onStarted={() => setStarted((value) => value + 1)} />
      <div className="w-full empty:hidden">
        <MyExports kinds={[kind]} refreshKey={started} />
      </div>
    </div>
  )
}

export function StartExportButton({ kind, label, onStarted }: { kind: OwnExport; label: string; onStarted: () => void }) {
  const [sending, setSending] = useState(false)
  return (
    <Button
      variant="secondary"
      type="button"
      disabled={sending}
      onClick={async () => {
        setSending(true)
        try {
          await requestExport({ kind })
          toast.success('Preparing your file. It appears here when it is ready.')
          onStarted()
        } catch (error) {
          toast.error(getApiErrorMessage(error, 'Could not start the export'))
        } finally {
          setSending(false)
        }
      }}
    >
      <Download aria-hidden="true" />
      {label}
    </Button>
  )
}
