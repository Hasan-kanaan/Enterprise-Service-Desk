import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { CompanyKnowledgeDocumentRow, CompanyKnowledgeListHeader } from '@/components/CompanyKnowledgeDocumentRow'
import { CompanyKnowledgeAudienceDialog } from '@/components/CompanyKnowledgeAudienceDialog'
import { CompanyKnowledgeSearch } from '@/components/CompanyKnowledgeSearch'
import { FileText, Upload } from 'lucide-react'
import { EmptyState } from '@/components/patterns/EmptyState'
import { PageHeader } from '@/components/patterns/PageHeader'
import { SearchInput } from '@/components/patterns/SearchInput'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { Button } from '@/components/ui/button'
import { useListFilters } from '@/hooks/useListFilters'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { companyKnowledgeFileProblem } from '@/company-knowledge-upload'
import {
  CompanyKnowledgeUploader,
  type CompanyKnowledgeBatchResult,
} from '@/components/CompanyKnowledgeUploader'
import { useResource } from '@/hooks/useResource'
import { PAGE_SIZE, usePageParam } from '@/hooks/useNumberedList'
import { Pagination } from '@/components/patterns/Pagination'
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

export function CompanyKnowledgePage() {
  const token = useAppSelector((state) => state.auth.accessToken)
  // Admins get a read-only view; the super admin uploads, reviews and publishes.
  const readOnly = useAppSelector((state) => state.auth.user?.role) !== 'SUPER_ADMIN'
  const { page, setPage } = usePageParam()
  const filters = useListFilters()
  const query = filters.get('search')
  const search = useDebouncedValue(query).trim()
  const resource = useResource(
    useCallback((signal: AbortSignal) => listCompanyKnowledge(signal, page, PAGE_SIZE, search), [page, search]),
  )
  const uploadFirst = useLocation().hash === '#upload'
  const openPicker = useRef<(() => void) | null>(null)
  const reload = resource.reload
  const [updates, setUpdates] = useState<Record<number, CompanyKnowledgeStatusUpdate>>({})
  const updatesRef = useRef(updates)
  const [now, setNow] = useState(0)
  const [changing, setChanging] = useState<CompanyKnowledgeDocument | null>(null)
  const restUpdatedAt = useMemo(() => {
    return new Map(
      (resource.data?.items ?? []).flatMap(
        (document) =>
          document.versions.map(
            (version) => [version.id, version.updatedAt] as const,
          ),
      ),
    )
  }, [resource.data])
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

  const documents = useMemo(() => {
    const items = resource.data?.items ?? []
    return items.map((document) => ({
      ...document,
      versions: document.versions.map((version) =>
        updates[version.id]
          ? applyCompanyKnowledgeStatus(version, updates[version.id])
          : version,
      ),
    }))
  }, [resource.data, updates])

  const latestVersions = useMemo(
    () => documents.flatMap((document) => document.versions.slice(0, 1)),
    [documents],
  )
  const queue = useMemo(
    () =>
      (resource.data?.queue ?? []).map((version) => {
        const update = updates[version.id]
        return update && Date.parse(update.updatedAt) > Date.parse(version.updatedAt)
          ? { ...version, status: update.status }
          : version
      }),
    [resource.data, updates],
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
      // New documents come first: show them.
      if (page > 1) setPage(1)
      else resource.reload()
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
      resource.reload()
      toast.success('New version added to the queue')
    } catch (error) {
      toast.error(
        getApiErrorMessage(error, 'The new version could not be uploaded.'),
      )
    }
  }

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
    <div className="ticket-workspace grid gap-6">
      <PageHeader
        title="Company knowledge"
        description={
          readOnly
            ? 'Reference documents for the assistant and AI suggestions. Only the super admin adds them and picks who may read them.'
            : 'Reference documents and their processing status.'
        }
        actions={
          !readOnly && (
            <Button onClick={() => openPicker.current?.()}>
              <Upload aria-hidden="true" />
              Upload documents
            </Button>
          )
        }
      />

      {!readOnly && (
        <CompanyKnowledgeUploader
          openRef={openPicker}
          startHere={uploadFirst}
          uploadFile={uploadCompanyKnowledge}
          onBatchComplete={finishUploadBatch}
          errorMessage={(error) =>
            getApiErrorMessage(error, 'This document could not be uploaded.')
          }
        />
      )}

      <CompanyKnowledgeSearch />

      <TableCard role="region" aria-label="Company documents">
        <TableCardHeader
          title="Documents"
          count={resource.data.total}
          actions={
            <SearchInput
              wrapperClassName="w-[240px]"
              aria-label="Search documents"
              placeholder="Search by title"
              value={query}
              maxLength={120}
              onChange={(event) => filters.set('search', event.target.value)}
            />
          }
        />
        {documents.length ? (
          <>
            <CompanyKnowledgeListHeader />
            <ul className="m-0 list-none p-0">
              {documents.map((document) => {
                const version = document.versions[0]
                if (!version) return null
                return (
                  <CompanyKnowledgeDocumentRow
                    key={document.id}
                    document={document}
                    now={now}
                    aiSearchSetUp={resource.data?.aiSearchSetUp}
                    queueAhead={companyKnowledgeQueueAhead(version, queue)}
                    onRetryProcessing={retryProcessing}
                    onRetrySearch={retrySearch}
                    onUploadVersion={uploadVersion}
                    onChangeAudience={setChanging}
                    readOnly={readOnly}
                  />
                )
              })}
            </ul>
          </>
        ) : (
          <EmptyState
            icon={FileText}
            title={search ? 'No matching documents' : 'No company documents yet'}
            description={search ? 'Try a different title.' : readOnly ? undefined : 'Add a document to start the queue.'}
          />
        )}
        <Pagination
          page={page}
          pageSize={resource.data.pageSize}
          total={resource.data.total}
          busy={resource.loading}
          onPageChange={setPage}
          label="Document pages"
        />
      </TableCard>
      {changing && (
        <CompanyKnowledgeAudienceDialog
          document={changing}
          onClose={() => setChanging(null)}
          onDone={() => {
            setChanging(null)
            resource.reload()
            toast.success('Who may read this was changed')
          }}
        />
      )}
    </div>
  )
}
