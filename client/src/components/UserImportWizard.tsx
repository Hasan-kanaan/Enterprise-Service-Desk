import { useState, useRef } from 'react'
import { Check } from 'lucide-react'
import { Modal } from './Modal'
import { getApiErrorMessage } from '@/services/api'
import {
  commitImport,
  downloadImportTemplate,
  IMPORT_FIELDS,
  inspectImport,
  previewImport,
  type ImportMapping,
  type ImportPreview,
  type ImportResult,
  type ImportRow,
  type ImportSheetInfo,
} from '@/services/userImport.service'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AttachmentPicker } from '@/components/patterns/AttachmentPicker'
import { Notice } from '@/components/patterns/Notice'
import { OptionalTag } from '@/components/patterns/OptionalTag'
import { cn } from '@/lib/utils'

const MAX_BYTES = 5 * 1024 * 1024
type Step = 'file' | 'columns' | 'preview' | 'done'
const STEPS: [Step, string][] = [
  ['file', 'File'],
  ['columns', 'Columns'],
  ['preview', 'Check'],
  ['done', 'Done'],
]
const ACTIONS: Record<ImportRow['action'], { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' }> = {
  create: { label: 'New', tone: 'success' },
  update: { label: 'Update', tone: 'info' },
  unchanged: { label: 'No change', tone: 'neutral' },
  problem: { label: 'Problem', tone: 'danger' },
}
const accounts = (count: number) => `${count} ${count === 1 ? 'account' : 'accounts'}`

export function UserImportWizard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>('file')
  const [file, setFile] = useState<File | null>(null)
  const [sheets, setSheets] = useState<ImportSheetInfo[]>([])
  const [sheet, setSheet] = useState('')
  const [mapping, setMapping] = useState<ImportMapping>({})
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [onlyProblems, setOnlyProblems] = useState(false)

  const current = sheets.find((s) => s.name === sheet)
  const run = async (action: () => Promise<void>, fallback: string) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(getApiErrorMessage(caught, fallback))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const chooseSheet = (info: ImportSheetInfo) => {
    setSheet(info.name)
    setMapping(info.suggested)
  }
  const inspect = () =>
    run(async () => {
      if (!file) return
      const found = await inspectImport(file)
      setSheets(found.sheets)
      const first = found.sheets.find((s) => s.dataRows > 0) ?? found.sheets[0]
      if (first) chooseSheet(first)
      setStep('columns')
    }, 'The file could not be read.')
  const check = () =>
    run(async () => {
      if (!file) return
      setPreview(await previewImport(file, sheet, mapping))
      setOnlyProblems(false)
      setStep('preview')
    }, 'The file could not be checked.')
  const save = () =>
    run(async () => {
      if (!file || !preview) return
      setResult(await commitImport(file, sheet, mapping, preview.fingerprint))
      setStep('done')
      onDone()
    }, 'The import failed. Nothing was saved.')

  const missing = IMPORT_FIELDS.filter((f) => f.required && mapping[f.key] === undefined)
  const columns = Object.values(mapping)
  const duplicate = new Set(columns).size !== columns.length
  const rows = preview?.rows.filter((r) => !onlyProblems || r.action === 'problem') ?? []

  const importable = preview ? preview.counts.create + preview.counts.update : 0

  return (
    <Modal title="Import accounts" size="large" onClose={onClose} busy={busy}>
      <Steps current={step} />
      {error && <Notice tone="danger" role="alert">{error}</Notice>}

      {step === 'file' && (
        <>
          <AttachmentPicker
            label="File"
            caption="One Excel (.xlsx) or CSV file, up to 5 MB and 2,000 people"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            multiple={false}
            files={file ? [file] : []}
            onFilesChange={(next) => {
              setError(null)
              setFile(next[0] ?? null)
            }}
            validate={([chosen]) =>
              chosen.size > MAX_BYTES ? `${chosen.name} is larger than 5 MB.` : null
            }
          />
          <ul className="grid list-disc gap-1.5 pl-5 text-small text-muted-foreground">
            <li>One person per row, with a header row. People are matched by email.</li>
            <li>Empty cells leave a person’s details as they are.</li>
            <li>Existing people keep their role. New people are employees unless the file says otherwise.</li>
            <li>Departments and regions must already exist, with the same name.</li>
            <li>Put “;” between the emails of additional line managers. They replace the current ones.</li>
            <li>New people get an activation email once you import.</li>
          </ul>
          <p className="text-small text-muted-foreground">
            Not sure about the format?{' '}
            <Button variant="link" type="button" onClick={downloadImportTemplate}>
              Download the template
            </Button>
          </p>
          <div className="form-footer">
            <Button variant="secondary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={!file || busy} onClick={inspect}>
              {busy ? 'Reading…' : 'Next'}
            </Button>
          </div>
        </>
      )}

      {step === 'columns' && current && (
        <>
          {sheets.length > 1 && (
            <label className="field">
              Sheet
              <select
                value={sheet}
                onChange={(event) => chooseSheet(sheets.find((s) => s.name === event.target.value)!)}
              >
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name} ({s.dataRows} rows)
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="text-small text-muted-foreground">
            Match each detail to a column in your file. {current.dataRows} {current.dataRows === 1 ? 'person' : 'people'} found.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {IMPORT_FIELDS.map((field) => (
              <label key={field.key} className="field">
                <span>
                  {field.label}
                  {!field.required && <OptionalTag />}
                </span>
                <select
                  value={mapping[field.key] ?? ''}
                  onChange={(event) => {
                    const next = { ...mapping }
                    if (event.target.value === '') delete next[field.key]
                    else next[field.key] = Number(event.target.value)
                    setMapping(next)
                  }}
                >
                  <option value="">{field.required ? 'Choose a column' : 'Not in this file'}</option>
                  {current.headers.map((header, index) => (
                    <option key={index} value={index}>
                      {header || `Column ${index + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {duplicate && <Notice tone="danger" role="alert">Each column can be used for one detail only.</Notice>}
          <div className="form-footer">
            {!!missing.length && <p className="form-reason" role="status">Choose the column for {missing[0].label.toLowerCase()}.</p>}
            <Button variant="secondary" type="button" onClick={() => setStep('file')}>
              Back
            </Button>
            <Button
              type="button"
              disabled={busy || !!missing.length || duplicate || !current.dataRows}
              onClick={check}
            >
              {busy ? 'Checking…' : 'Check the file'}
            </Button>
          </div>
        </>
      )}

      {step === 'preview' && preview && (
        <>
          {preview.counts.problem > 0 && (
            <Notice
              tone="warning"
              action={
                <label className="inline-flex cursor-pointer items-center gap-2 text-small">
                  <input type="checkbox" className="size-4 accent-primary" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} />
                  Show only problems
                </label>
              }
            >
              {preview.counts.problem === 1 ? '1 row needs' : `${preview.counts.problem} rows need`} fixing before you can import
            </Notice>
          )}
          <p className="flex flex-wrap gap-2" role="status">
            <Badge tone="success">{preview.counts.create} new</Badge>
            <Badge tone="info">{preview.counts.update} updated</Badge>
            <Badge>{preview.counts.unchanged} unchanged</Badge>
            <Badge tone={preview.counts.problem ? 'danger' : 'neutral'}>
              {preview.counts.problem} {preview.counts.problem === 1 ? 'problem' : 'problems'}
            </Badge>
          </p>
          <div className="!mx-0 border-t border-border">
            <Table label="Rows in the file">
              <TableHeader>
                <tr>
                  <TableHead scope="col">Row</TableHead>
                  <TableHead scope="col">Person</TableHead>
                  <TableHead scope="col">What happens</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.row} className={`import-${row.action} align-top`}>
                    <TableCell className="text-muted-foreground tabular-nums">{row.row}</TableCell>
                    <TableCell className="[overflow-wrap:anywhere]">
                      <span className="block font-medium">{row.name || '—'}</span>
                      <span className="text-caption text-muted-foreground">{row.email || 'No email'}</span>
                    </TableCell>
                    <TableCell>
                      <div className="grid justify-items-start gap-1">
                        <Badge tone={ACTIONS[row.action].tone}>{ACTIONS[row.action].label}</Badge>
                        {row.problems.map((problem, index) => (
                          <span key={index} className="text-danger">{problem.message}</span>
                        ))}
                        {row.changes.map((change) => (
                          <span key={change.field}>
                            {change.field}: <span className="text-muted-foreground">{change.from}</span> → {change.to}
                          </span>
                        ))}
                        {row.notes.map((note) => (
                          <span key={note} className="text-caption text-muted-foreground">{note}</span>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="form-footer">
            {preview.counts.problem > 0 && <p className="form-reason">Fix the file, then go back and check it again.</p>}
            <Button variant="secondary" type="button" disabled={busy} onClick={() => setStep('file')}>
              Back
            </Button>
            <Button type="button" disabled={busy || preview.counts.problem > 0 || !importable} onClick={save}>
              {busy ? 'Importing…' : `Import ${accounts(importable)}`}
            </Button>
          </div>
        </>
      )}

      {step === 'done' && result && (
        <>
          <Notice tone="success" role="status" title={`${accounts(result.created + result.updated)} imported`}>
            {result.created} new, {result.updated} updated, {result.unchanged} unchanged.
          </Notice>
          {result.invitationsQueued > 0 && (
            <p className="text-small text-muted-foreground">
              {result.invitationsQueued === 1 ? '1 activation email is' : `${result.invitationsQueued} activation emails are`} on
              the way.
            </p>
          )}
          <div className="form-footer">
            <Button type="button" onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}

function Steps({ current }: { current: Step }) {
  const at = STEPS.findIndex(([step]) => step === current)
  return (
    <ol className="flex list-none flex-wrap gap-x-5 gap-y-2 p-0" aria-label="Steps">
      {STEPS.map(([step, label], index) => (
        <li
          key={step}
          aria-current={index === at ? 'step' : undefined}
          className={cn('inline-flex items-center gap-2 text-label text-muted-foreground', index === at && 'text-foreground')}
        >
          <span
            className={cn(
              'inline-flex size-5 items-center justify-center rounded-full bg-surface-3 text-caption',
              index === at && 'bg-primary text-primary-foreground',
              index < at && 'bg-success-soft text-success',
            )}
          >
            {index < at ? <Check className="size-3" aria-label="Finished" /> : index + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  )
}
