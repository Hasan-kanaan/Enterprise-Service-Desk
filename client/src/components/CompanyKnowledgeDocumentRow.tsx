import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileSearch,
  LoaderCircle,
  RotateCcw,
} from 'lucide-react'
import {
  companyKnowledgeStatusDisplay,
  formatElapsedMinutes,
  formatQueueAhead,
} from '@/company-knowledge-status'
import { COMPANY_KNOWLEDGE_ACCEPT } from '@/company-knowledge-upload'
import type {
  CompanyKnowledgeDocument,
  CompanyKnowledgeVersion,
} from '@/types/companyKnowledge'

function statusClass(version: CompanyKnowledgeVersion) {
  if (version.status === 'PUBLISHED' && version.searchIndexStatus !== 'READY')
    return version.searchIndexStatus === 'FAILED' ? 'failed' : 'processing'
  return version.status.toLowerCase().replaceAll('_', '-')
}

function hasReviewPage(version: CompanyKnowledgeVersion) {
  return (
    version.status === 'READY_FOR_REVIEW' ||
    version.status === 'PUBLISHED' ||
    version.status === 'DEACTIVATED' ||
    version.status === 'REJECTED'
  )
}

export function CompanyKnowledgeDocumentRow({
  document,
  now,
  queueAhead,
  onRetryProcessing,
  onRetrySearch,
  onUploadVersion,
  readOnly = false,
}: {
  document: CompanyKnowledgeDocument
  now: number
  queueAhead: number | null
  onRetryProcessing: (versionId: number) => Promise<void>
  onRetrySearch: (versionId: number) => Promise<void>
  onUploadVersion: (documentId: number, file: File) => Promise<void>
  /** Admin view: status only, no review, retry or upload. */
  readOnly?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'retry' | 'search' | 'upload' | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [latest, ...older] = document.versions
  if (!latest) return null

  const display = companyKnowledgeStatusDisplay(
    latest.status,
    latest.processingStartedAt,
    now,
    latest.searchIndexStatus,
  )
  const converting =
    latest.status === 'UPLOADED' || latest.status === 'PROCESSING'

  const run = async (
    kind: 'retry' | 'search' | 'upload',
    action: () => Promise<void>,
  ) => {
    if (busy) return
    setBusy(kind)
    try {
      await action()
    } finally {
      setBusy(null)
    }
  }

  return (
    <li className="company-knowledge-item ck-document">
      <div className="ck-document-row">
        <div className="company-knowledge-item-main">
          <div className="company-knowledge-item-title">
            <h3>{document.title}</h3>
            <span className="quiet-note">
              Version {latest.versionNumber} · {latest.originalName}
            </span>
          </div>
          <div className="company-knowledge-item-state">
            <span
              className={`status-badge company-knowledge-status-${statusClass(latest)}`}
            >
              {display.processing && (
                <LoaderCircle
                  size={14}
                  className="company-knowledge-spinner"
                  aria-hidden="true"
                />
              )}
              {display.label}
            </span>
            {latest.status === 'PROCESSING' && display.elapsedMinutes !== null && (
              <span className="quiet-note">
                {formatElapsedMinutes(display.elapsedMinutes)}
              </span>
            )}
            {queueAhead !== null && (
              <span className="quiet-note">{formatQueueAhead(queueAhead)}</span>
            )}
            {latest.status === 'FAILED' && latest.processingError && (
              <p className="company-knowledge-error">{latest.processingError}</p>
            )}
            {latest.status === 'PUBLISHED' &&
              latest.searchIndexStatus === 'FAILED' &&
              latest.searchIndexError && (
                <p className="company-knowledge-error">{latest.searchIndexError}</p>
              )}
          </div>
        </div>

        {!readOnly && <div className="ck-document-actions">
          {hasReviewPage(latest) && (
            <Link
              className="button secondary"
              to={`/admin/company-knowledge/versions/${latest.id}/review`}
            >
              <FileSearch size={15} aria-hidden="true" />
              {latest.status === 'READY_FOR_REVIEW' ? 'Review' : 'View'}
            </Link>
          )}
          {latest.status === 'FAILED' && (
            <button
              className="button secondary"
              type="button"
              onClick={() => void run('retry', () => onRetryProcessing(latest.id))}
              disabled={busy !== null}
            >
              <RotateCcw size={15} aria-hidden="true" />
              {busy === 'retry' ? 'Retrying...' : 'Retry'}
            </button>
          )}
          {latest.status === 'PUBLISHED' && latest.searchIndexStatus === 'FAILED' && (
            <button
              className="button secondary"
              type="button"
              onClick={() => void run('search', () => onRetrySearch(latest.id))}
              disabled={busy !== null}
            >
              <RotateCcw size={15} aria-hidden="true" />
              {busy === 'search' ? 'Retrying...' : 'Retry search setup'}
            </button>
          )}
          <button
            className="button secondary"
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy !== null || converting}
            title={
              converting
                ? 'Wait for the current version to finish converting.'
                : 'Upload an updated file for this document'
            }
          >
            <FilePlus2 size={15} aria-hidden="true" />
            {busy === 'upload' ? 'Uploading...' : 'New version'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept={COMPANY_KNOWLEDGE_ACCEPT}
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file)
                void run('upload', () => onUploadVersion(document.id, file))
            }}
          />
        </div>}
      </div>

      {older.length > 0 && (
        <div className="ck-history">
          <button
            type="button"
            className="ck-history-toggle"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((open) => !open)}
          >
            {historyOpen ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
            Version history ({older.length} earlier)
          </button>
          {historyOpen && (
            <ul className="ck-history-list">
              {older.map((version) => {
                const versionDisplay = companyKnowledgeStatusDisplay(
                  version.status,
                  version.processingStartedAt,
                  now,
                  version.searchIndexStatus,
                )
                return (
                  <li key={version.id}>
                    <span>
                      <strong>Version {version.versionNumber}</strong> ·{' '}
                      {version.originalName} ·{' '}
                      {new Date(version.createdAt).toLocaleDateString()}
                    </span>
                    <span
                      className={`status-badge company-knowledge-status-${statusClass(version)}`}
                    >
                      {versionDisplay.label}
                    </span>
                    {!readOnly && hasReviewPage(version) && (
                      <Link
                        className="ck-history-link"
                        to={`/admin/company-knowledge/versions/${version.id}/review`}
                      >
                        {version.status === 'READY_FOR_REVIEW' ? 'Review' : 'View'}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}
