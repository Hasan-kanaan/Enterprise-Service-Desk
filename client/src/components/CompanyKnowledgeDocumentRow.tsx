import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  LoaderCircle,
  RotateCcw,
  Users,
} from 'lucide-react'
import {
  companyKnowledgeStatusDisplay,
  formatElapsedMinutes,
  formatQueueAhead,
  olderPublishedVersion,
} from '@/company-knowledge-status'
import { COMPANY_KNOWLEDGE_ACCEPT } from '@/company-knowledge-upload'
import { companyKnowledgeAudience } from '@/company-knowledge-audience'
import type {
  CompanyKnowledgeDocument,
  CompanyKnowledgeVersion,
} from '@/types/companyKnowledge'
import { ActionMenu, ActionMenuItem } from './ActionMenu'
import { HiddenFileInput } from './patterns/AttachmentPicker'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { formatDate } from '@/types/ticketPresentation'

function statusTone(version: CompanyKnowledgeVersion): 'info' | 'warning' | 'success' | 'danger' | 'neutral' {
  if (version.status === 'PUBLISHED')
    return version.searchIndexStatus === 'FAILED' ? 'danger' : version.searchIndexStatus === 'READY' || !version.searchIndexStatus ? 'success' : 'info'
  if (version.status === 'FAILED' || version.status === 'REJECTED') return 'danger'
  if (version.status === 'READY_FOR_REVIEW') return 'warning'
  if (version.status === 'DEACTIVATED') return 'neutral'
  return 'info'
}

function StatusBadge({ version, now, aiSearchSetUp }: { version: CompanyKnowledgeVersion; now: number; aiSearchSetUp?: boolean }) {
  const display = companyKnowledgeStatusDisplay(version.status, version.processingStartedAt, now, version.searchIndexStatus, aiSearchSetUp)
  const waiting = version.status === 'PUBLISHED' && version.searchIndexStatus === 'PENDING' && aiSearchSetUp === false
  return (
    <Badge tone={waiting ? 'warning' : statusTone(version)} className="gap-1">
      {display.processing && <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />}
      {display.label}
    </Badge>
  )
}

const fileType = (name: string) => name.split('.').at(-1)?.toUpperCase() ?? ''

/** Columns shared with the list's header row. */
const COMPANY_KNOWLEDGE_COLUMNS = 'grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_170px_110px_150px] lg:grid-cols-[minmax(0,1fr)_230px_150px_150px]'

function hasReviewPage(version: CompanyKnowledgeVersion) {
  return (
    version.status === 'READY_FOR_REVIEW' ||
    version.status === 'PUBLISHED' ||
    version.status === 'DEACTIVATED' ||
    version.status === 'REJECTED'
  )
}

export function CompanyKnowledgeListHeader() {
  return (
    <div className={`hidden gap-x-4 border-b border-border bg-surface-2 px-6 max-sm:px-4 py-2.5 text-overline font-semibold text-muted-foreground uppercase sm:grid ${COMPANY_KNOWLEDGE_COLUMNS}`} aria-hidden="true">
      <span>Document</span>
      <span>Status</span>
      <span>Updated</span>
      <span />
    </div>
  )
}

export function CompanyKnowledgeDocumentRow({
  document,
  now,
  aiSearchSetUp,
  queueAhead,
  onRetryProcessing,
  onRetrySearch,
  onUploadVersion,
  onChangeAudience,
  readOnly = false,
}: {
  document: CompanyKnowledgeDocument
  now: number
  aiSearchSetUp?: boolean
  queueAhead: number | null
  onRetryProcessing: (versionId: number) => Promise<void>
  onRetrySearch: (versionId: number) => Promise<void>
  onUploadVersion: (documentId: number, file: File) => Promise<void>
  onChangeAudience: (document: CompanyKnowledgeDocument) => void
  /** Admin view: status only, no review, retry or upload. */
  readOnly?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'retry' | 'search' | 'upload' | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [latest, ...older] = document.versions
  if (!latest) return null
  const audience = companyKnowledgeAudience(document.audience)
  const stillPublished = olderPublishedVersion(document.versions)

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
    <li className="border-b border-border last:border-b-0">
      <div className={`grid items-center gap-x-4 gap-y-2 px-6 py-3 max-sm:px-4 ${COMPANY_KNOWLEDGE_COLUMNS}`}>
        <div className="flex min-w-0 items-center gap-3 max-sm:col-span-2">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-muted-foreground">
            <FileText className="size-4" aria-hidden="true" />
          </span>
          <div className="grid min-w-0">
            <h3 className="m-0 truncate text-small font-semibold" title={document.title}>{document.title}</h3>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
              Version {latest.versionNumber} · {fileType(latest.originalName)}
              {audience && (
                <Badge tone={audience.tone} title={audience.description}>
                  <span className="sr-only">Who may read this: </span>
                  {audience.label}
                </Badge>
              )}
            </span>
          </div>
        </div>
        <div className="grid justify-items-start gap-1 max-sm:col-span-2">
          <StatusBadge version={latest} now={now} aiSearchSetUp={aiSearchSetUp} />
          {latest.status === 'PUBLISHED' && latest.searchIndexStatus === 'PENDING' && aiSearchSetUp === false && (
            <span className="text-caption text-muted-foreground">AI search isn’t set up</span>
          )}
          {stillPublished && (
            <span className="text-caption text-muted-foreground">
              Version {stillPublished.versionNumber} is still published
            </span>
          )}
          {latest.status === 'PROCESSING' && display.elapsedMinutes !== null && (
            <span className="text-caption text-muted-foreground">{formatElapsedMinutes(display.elapsedMinutes)}</span>
          )}
          {queueAhead !== null && <span className="text-caption text-muted-foreground">{formatQueueAhead(queueAhead)}</span>}
        </div>
        <span className="text-caption text-muted-foreground">
          <span className="sr-only">Updated </span>
          {formatDate(latest.updatedAt, true)}
        </span>
        <div className="flex items-center justify-end gap-1">
          {!readOnly && hasReviewPage(latest) && (
            <Button asChild variant="ghost" size="sm">
              <Link to={`/admin/company-knowledge/versions/${latest.id}/review`}>
                {latest.status === 'READY_FOR_REVIEW' ? 'Review' : 'View'}
              </Link>
            </Button>
          )}
          {!readOnly && latest.status === 'FAILED' && (
            <Button variant="ghost" size="sm" type="button" onClick={() => void run('retry', () => onRetryProcessing(latest.id))} disabled={busy !== null}>
              <RotateCcw aria-hidden="true" />
              {busy === 'retry' ? 'Retrying...' : 'Retry'}
            </Button>
          )}
          {!readOnly && latest.status === 'PUBLISHED' && latest.searchIndexStatus === 'FAILED' && (
            <Button variant="ghost" size="sm" type="button" onClick={() => void run('search', () => onRetrySearch(latest.id))} disabled={busy !== null}>
              <RotateCcw aria-hidden="true" />
              {busy === 'search' ? 'Retrying...' : 'Retry search setup'}
            </Button>
          )}
          {!readOnly && (
            <>
              <ActionMenu label={`More options for ${document.title}`} heading={document.title}>
                <ActionMenuItem
                  icon={<FilePlus2 />}
                  onClick={() => inputRef.current?.click()}
                  disabled={busy !== null || converting}
                  title={converting ? 'Wait for the current version to finish converting.' : 'Upload an updated file for this document'}
                >
                  {busy === 'upload' ? 'Uploading...' : 'New version'}
                </ActionMenuItem>
                <ActionMenuItem icon={<Users />} onClick={() => onChangeAudience(document)}>
                  Who may read this
                </ActionMenuItem>
              </ActionMenu>
              <HiddenFileInput
                inputRef={inputRef}
                accept={COMPANY_KNOWLEDGE_ACCEPT}
                aria-label={`New version of ${document.title}`}
                onFiles={([file]) => void run('upload', () => onUploadVersion(document.id, file))}
              />
            </>
          )}
        </div>
      </div>
      {latest.status === 'FAILED' && latest.processingError && (
        <p className="m-0 px-6 max-sm:px-4 pb-3 text-caption text-danger">{latest.processingError}</p>
      )}
      {latest.status === 'PUBLISHED' && latest.searchIndexStatus === 'FAILED' && latest.searchIndexError && (
        <p className="m-0 px-6 max-sm:px-4 pb-3 text-caption text-danger">{latest.searchIndexError}</p>
      )}
      {latest.status === 'PUBLISHED' && latest.searchIndexStatus === 'PENDING' && latest.searchIndexError && (
        <p className="m-0 px-6 max-sm:px-4 pb-3 text-caption text-muted-foreground">{latest.searchIndexError}</p>
      )}

      {older.length > 0 && (
        <div className="px-6 max-sm:px-4 pb-3">
          <button
            type="button"
            className="inline-flex min-h-8 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-caption text-muted-foreground hover:text-foreground"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((open) => !open)}
          >
            {historyOpen ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
            Version history ({older.length} earlier)
          </button>
          {historyOpen && (
            <ul className="m-0 mt-1 grid list-none gap-1 rounded-lg bg-surface-2 p-2">
              {older.map((version) => (
                <li key={version.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1 text-caption">
                  <span className="text-muted-foreground">
                    <strong className="font-medium text-foreground">Version {version.versionNumber}</strong> ·{' '}
                    {version.originalName} · {formatDate(version.createdAt)}
                  </span>
                  <StatusBadge version={version} now={now} aiSearchSetUp={aiSearchSetUp} />
                  {!readOnly && hasReviewPage(version) && (
                    <Link className="text-primary" to={`/admin/company-knowledge/versions/${version.id}/review`}>
                      {version.status === 'READY_FOR_REVIEW' ? 'Review' : 'View'}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}
