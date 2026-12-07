import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { CompanyKnowledgeDocumentRow } from '@/components/CompanyKnowledgeDocumentRow'
import { companyKnowledgeFileProblem } from '@/company-knowledge-upload'
import {
  CompanyKnowledgeUploader,
  type CompanyKnowledgeBatchResult,
} from '@/components/CompanyKnowledgeUploader'
import { useResource } from '@/hooks/useResource'
import { useAppSelector } from '@/hooks/storeHooks'
import { getApiErrorMessage } from '@/services/api'
import {
  listCompanyKnowledge,
  retryCompanyKnowledgeSearchIndex,
  retryCompanyKnowledgeVersion,
  uploadCompanyKnowledge,
  uploadCompanyKnowledgeVersion,
} from '@/services/company-knowledge.service'
import { subscribeCompanyKnowledgeStatus } from '@/services/company-knowledge-status.socket'
import {
  applyCompanyKnowledgeStatus,
  companyKnowledgeQueueAhead,
  isCompanyKnowledgeStatusUpdateNotOlder,
} from '@/company-knowledge-status'
import type {
  CompanyKnowledgeDocument,
  CompanyKnowledgeStatusUpdate,
} from '@/types/companyKnowledge'
import '@/company-knowledge.css'

export function CompanyKnowledgePage() {
  const token = useAppSelector((state) => state.auth.accessToken)
  // Admins get a read-only view; the super admin uploads, reviews and publishes.
  const readOnly = useAppSelector((state) => state.auth.user?.role) !== 'SUPER_ADMIN'
  const resource = useResource(listCompanyKnowledge)
  const reload = resource.reload
  const [updates, setUpdates] = useState<Record<number, CompanyKnowledgeStatusUpdate>>({})
  const updatesRef = useRef(updates)
  const [now, setNow] = useState(0)
  const [extraPages, setExtraPages] = useState<{
    base: NonNullable<typeof resource.data>
    items: CompanyKnowledgeDocument[]
    cursor: string | null
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)

  const restUpdatedAt = useMemo(() => {
    const additionalItems =
      extraPages && extraPages.base === resource.data ? extraPages.items : []
    return new Map(
      [...(resource.data?.items ?? []), ...additionalItems].flatMap(
        (document) =>
          document.versions.map(
            (version) => [version.id, version.updatedAt] as const,
          ),
      ),
    )
  }, [extraPages, resource.data])
  const restUpdatedAtRef = useRef(restUpdatedAt)
  useLayoutEffect(() => {
    restUpdatedAtRef.current = restUpdatedAt
  }, [restUpdatedAt])

  useEffect(() => {
    if (!token || readOnly) return
    return subscribeCompanyKnowledgeStatus(token, {
      onStatus: (status) => {
        const previous = updatesRef.current[status.versionId]
        if (
          !isCompanyKnowledgeStatusUpdateNotOlder(
            status,
            previous,
            restUpdatedAtRef.current.get(status.versionId),
          )
        )
          return
        const next = { ...updatesRef.current, [status.versionId]: status }
        updatesRef.current = next
        setUpdates(next)
        if (status.status === 'FAILED') reload()
      },
      onConnected: reload,
    })
  }, [token, reload, readOnly])

  const nextCursor =
    extraPages && extraPages.base === resource.data
      ? extraPages.cursor
      : resource.data?.nextCursor ?? null
  const documents = useMemo(() => {
    const pageItems =
      extraPages && extraPages.base === resource.data ? extraPages.items : []
    const items = [...(resource.data?.items ?? []), ...pageItems]
    return items.map((document) => ({
      ...document,
      versions: document.versions.map((version) =>
        updates[version.id]
          ? applyCompanyKnowledgeStatus(version, updates[version.id])
          : version,
      ),
    }))
  }, [extraPages, resource.data, updates])

  const latestVersions = useMemo(
    () => documents.flatMap((document) => document.versions.slice(0, 1)),
    [documents],
  )
  const processing = latestVersions.some(
    (version) => version.status === 'PROCESSING',
  )
  useEffect(() => {
    if (!processing) return
    const refresh = () => setNow(Date.now())
    const startTimer = window.setTimeout(refresh, 0)
    const timer = window.setInterval(refresh, 15_000)
    return () => {
      window.clearTimeout(startTimer)
      window.clearInterval(timer)
    }
  }, [processing])

  const finishUploadBatch = ({ uploaded, failed }: CompanyKnowledgeBatchResult) => {
    if (uploaded > 0) {
      setExtraPages(null)
      resource.reload()
    }
    const added =
      uploaded === 1 ? '1 document added' : `${uploaded} documents added`
    if (failed === 0) toast.success(`${added} to the queue`)
    else if (uploaded === 0)
      toast.error(
        failed === 1
          ? 'The document could not be uploaded.'
          : `${failed} documents could not be uploaded.`,
      )
    else
      toast.warning(
        `${added} to the queue; ${failed} could not be uploaded.`,
      )
  }

  const retryProcessing = async (versionId: number) => {
    try {
      await retryCompanyKnowledgeVersion(versionId)
      resource.reload()
      toast.success('Document queued for processing')
    } catch (error) {
      toast.error(
        getApiErrorMessage(error, 'The document could not be retried.'),
      )
    }
  }

  const retrySearch = async (versionId: number) => {
    try {
      await retryCompanyKnowledgeSearchIndex(versionId)
      resource.reload()
      toast.success('Search setup will be tried again')
    } catch (error) {
      toast.error(
        getApiErrorMessage(error, 'Search setup could not be retried.'),
      )
    }
  }

  const uploadVersion = async (documentId: number, file: File) => {
    const problem = companyKnowledgeFileProblem(file)
    if (problem) {
      toast.error(problem)
      return
    }
    try {
      await uploadCompanyKnowledgeVersion(documentId, file)
      setExtraPages(null)
      resource.reload()
      toast.success('New version added to the queue')
    } catch (error) {
      toast.error(
        getApiErrorMessage(error, 'The new version could not be uploaded.'),
      )
    }
  }

  const loadMore = useCallback(async () => {
    const base = resource.data
    if (!base || !nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await listCompanyKnowledge(undefined, nextCursor)
      setExtraPages((current) => ({
        base,
        items: [
          ...(current?.base === base ? current.items : []),
          ...page.items,
        ],
        cursor: page.nextCursor,
      }))
    } catch (error) {
      toast.error(
        getApiErrorMessage(error, 'More company documents could not be loaded.'),
      )
    } finally {
      setLoadingMore(false)
    }
  }, [loadingMore, nextCursor, resource.data])

  if (resource.loading && !resource.data)
    return <LoadingState variant="page" label="Loading company knowledge..." />
  if (resource.error || !resource.data)
    return (
      <ErrorState
        error={resource.error}
        onRetry={resource.reload}
        resourceName="company knowledge"
      />
    )

  return (
    <div className="ticket-workspace company-knowledge-page">
      <header className="page-heading">
        <div>
          <h1>Company knowledge</h1>
          <p className="muted">
            {readOnly
              ? 'The reference documents AI suggestions draw on. Only the super admin can add, review or publish them.'
              : 'Add reference documents and track their processing status.'}
          </p>
        </div>
      </header>

      {!readOnly && (
        <CompanyKnowledgeUploader
          uploadFile={uploadCompanyKnowledge}
          onBatchComplete={finishUploadBatch}
          errorMessage={(error) =>
            getApiErrorMessage(error, 'This document could not be uploaded.')
          }
        />
      )}

      <section className="panel company-knowledge-list" aria-label="Company documents">
        <div className="company-knowledge-list-heading">
          <h2>Documents</h2>
          <span className="quiet-note">{documents.length} shown</span>
        </div>
        {documents.length ? (
          <ul className="company-knowledge-items">
            {documents.map((document) => {
              const version = document.versions[0]
              if (!version) return null
              return (
                <CompanyKnowledgeDocumentRow
                  key={document.id}
                  document={document}
                  now={now}
                  queueAhead={companyKnowledgeQueueAhead(version, latestVersions)}
                  onRetryProcessing={retryProcessing}
                  onRetrySearch={retrySearch}
                  onUploadVersion={uploadVersion}
                  readOnly={readOnly}
                />
              )
            })}
          </ul>
        ) : (
          <p className="company-knowledge-empty">
            {readOnly
              ? 'No company documents yet.'
              : 'No company documents yet. Add a document to start the queue.'}
          </p>
        )}
        {nextCursor ? (
          <div className="company-knowledge-more">
            <button
              className="button secondary"
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
            >
              {loadingMore ? 'Loading...' : 'Load more'}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  )
}
