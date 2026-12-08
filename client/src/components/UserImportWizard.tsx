import { useState } from 'react'
import { Modal } from './Modal'
import { getApiErrorMessage } from '@/services/api'
import {
  commitImport,
  IMPORT_FIELDS,
  inspectImport,
  previewImport,
  type ImportMapping,
  type ImportPreview,
  type ImportResult,
  type ImportRow,
  type ImportSheetInfo,
} from '@/services/userImport.service'

const MAX_BYTES = 5 * 1024 * 1024
type Step = 'file' | 'columns' | 'preview' | 'done'
const ACTION_LABEL: Record<ImportRow['action'], string> = {
  create: 'New',
  update: 'Update',
  unchanged: 'No change',
  problem: 'Problem',
}

/**
 * Import accounts from .xlsx or .csv: choose a file, match its columns,
 * check every row, then save all of it at once. Nothing is stored until the
 * last step, and the server checks everything again then.
 */
export function UserImportWizard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>('file')
  const [file, setFile] = useState<File | null>(null)
  const [sheets, setSheets] = useState<ImportSheetInfo[]>([])
  const [sheet, setSheet] = useState('')
  const [mapping, setMapping] = useState<ImportMapping>({})
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [onlyProblems, setOnlyProblems] = useState(false)

  const current = sheets.find((s) => s.name === sheet)
  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(getApiErrorMessage(caught, fallback))
    } finally {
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

  return (
    <Modal title="Import accounts" onClose={onClose} busy={busy} presentation="drawer">
      <ol className="import-steps" aria-label="Steps">
        {(['file', 'columns', 'preview', 'done'] as const).map((s, i) => (
          <li key={s} aria-current={step === s ? 'step' : undefined}>
            {i + 1}. {{ file: 'File', columns: 'Columns', preview: 'Check', done: 'Done' }[s]}
          </li>
        ))}
      </ol>
      {error && (
        <div className="error-state" role="alert">
          <p>{error}</p>
        </div>
      )}

      {step === 'file' && (
        <>
          <p className="muted">
            Upload an Excel (.xlsx) or CSV file with one person per row and a header row. Up to 2,000 people and 5 MB.
            People are matched to existing accounts by email. Departments and regions must already exist and are
            matched by exact name; line managers are matched by email.
          </p>
          <label className="field">
            File
            <input
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null
                setError(chosen && chosen.size > MAX_BYTES ? 'The file is larger than 5 MB.' : null)
                setFile(chosen && chosen.size <= MAX_BYTES ? chosen : null)
              }}
            />
          </label>
          <ul className="small muted">
            <li>Blank cells leave an existing account's details as they are.</li>
            <li>The import never changes roles. New accounts are Employees unless the file gives a role.</li>
            <li>"Additional line managers" holds emails separated by ";" and replaces the person's current ones.</li>
            <li>New people get an activation email once the import is saved.</li>
          </ul>
          <div className="form-footer">
            <button type="button" className="button secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="button primary" disabled={!file || busy} onClick={inspect}>
              {busy ? 'Reading…' : 'Next'}
            </button>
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
          <p className="muted">
            Choose which column holds each detail. {current.dataRows} {current.dataRows === 1 ? 'person' : 'people'}{' '}
            below the header row.
          </p>
          <div className="import-mapping">
            {IMPORT_FIELDS.map((field) => (
              <label key={field.key} className="field">
                {field.label}
                {field.required && <span className="muted small"> (required)</span>}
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
          {duplicate && <p className="notice warning">Each column can be used for one detail only.</p>}
          <div className="form-footer">
            <button type="button" className="button secondary" onClick={() => setStep('file')}>
              Back
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || !!missing.length || duplicate || !current.dataRows}
              title={missing.length ? `Choose the column for ${missing[0].label}` : undefined}
              onClick={check}
            >
              {busy ? 'Checking…' : 'Check rows'}
            </button>
          </div>
        </>
      )}

      {step === 'preview' && preview && (
        <>
          <p className="import-summary" role="status">
            <strong>{preview.counts.create}</strong> new · <strong>{preview.counts.update}</strong> updated ·{' '}
            <strong>{preview.counts.unchanged}</strong> unchanged ·{' '}
            <strong className={preview.counts.problem ? 'import-problem-count' : undefined}>
              {preview.counts.problem}
            </strong>{' '}
            {preview.counts.problem === 1 ? 'problem' : 'problems'}
          </p>
          {preview.counts.problem > 0 && (
            <div className="notice warning">
              <p>Fix the rows with problems in the file and check it again. Nothing is saved until every row is fine.</p>
              <label>
                <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />{' '}
                Show only problems
              </label>
            </div>
          )}
          <div className="table-scroll">
            <table className="import-preview">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Person</th>
                  <th scope="col">What happens</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.row} className={`import-${row.action}`}>
                    <td>{row.row}</td>
                    <td>
                      <strong>{row.name || '—'}</strong>
                      <div className="small muted">{row.email || 'No email'}</div>
                    </td>
                    <td>
                      <span className={`import-action import-action-${row.action}`}>{ACTION_LABEL[row.action]}</span>
                      {!!row.problems.length && (
                        <ul className="import-problems">
                          {row.problems.map((problem, i) => (
                            <li key={i}>{problem.message}</li>
                          ))}
                        </ul>
                      )}
                      {!!row.changes.length && (
                        <ul className="small">
                          {row.changes.map((change) => (
                            <li key={change.field}>
                              {change.field}: <span className="muted">{change.from}</span> → {change.to}
                            </li>
                          ))}
                        </ul>
                      )}
                      {row.notes.map((note) => (
                        <p key={note} className="small muted">
                          {note}
                        </p>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-footer">
            <button type="button" className="button secondary" disabled={busy} onClick={() => setStep('columns')}>
              Back
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || preview.counts.problem > 0 || preview.counts.create + preview.counts.update === 0}
              onClick={save}
            >
              {busy
                ? 'Importing…'
                : `Import ${preview.counts.create + preview.counts.update} ${preview.counts.create + preview.counts.update === 1 ? 'account' : 'accounts'}`}
            </button>
          </div>
        </>
      )}

      {step === 'done' && result && (
        <>
          <p className="notice success" role="status">
            Imported: {result.created} new, {result.updated} updated, {result.unchanged} unchanged.
          </p>
          {result.invitationsQueued > 0 && (
            <p className="muted">
              {result.invitationsQueued === 1
                ? 'The new person will get an activation email'
                : `The ${result.invitationsQueued} new people will get an activation email`}{' '}
              in the next few minutes.
            </p>
          )}
          <div className="form-footer">
            <button type="button" className="button primary" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
