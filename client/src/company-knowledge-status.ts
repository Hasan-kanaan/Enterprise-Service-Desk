import type {
  CompanyKnowledgeSearchIndexStatus,
  CompanyKnowledgeStatusUpdate,
  CompanyKnowledgeVersion,
  CompanyKnowledgeVersionStatus,
} from '@/types/companyKnowledge'

export function companyKnowledgeStatusDisplay(
  status: CompanyKnowledgeVersionStatus,
  processingStartedAt: string | null,
  now: number,
  searchIndexStatus: CompanyKnowledgeSearchIndexStatus | null = null,
  aiSearchSetUp = true,
) {
  switch (status) {
    case 'UPLOADED':
      return { label: 'Waiting in queue', processing: false, elapsedMinutes: null }
    case 'PROCESSING':
      return {
        label: 'Extracting document text',
        processing: true,
        elapsedMinutes: elapsedProcessingMinutes(processingStartedAt, now),
      }
    case 'READY_FOR_REVIEW':
      return { label: 'Ready for review', processing: false, elapsedMinutes: null }
    case 'FAILED':
      return { label: 'Failed', processing: false, elapsedMinutes: null }
    case 'PUBLISHED':
      return {
        label:
          searchIndexStatus === 'READY'
            ? 'Published'
            : searchIndexStatus === 'PENDING'
              ? aiSearchSetUp
                ? 'Approved · preparing for search'
                : 'Approved · not live yet'
              : searchIndexStatus === 'FAILED'
                ? 'Approved · search setup failed'
                : 'Approved',
        processing: searchIndexStatus === 'PENDING' && aiSearchSetUp,
        elapsedMinutes: null,
      }
    case 'DEACTIVATED':
      return { label: 'Deactivated', processing: false, elapsedMinutes: null }
    case 'REJECTED':
      return { label: 'Rejected', processing: false, elapsedMinutes: null }
  }
}

export function elapsedProcessingMinutes(
  processingStartedAt: string | null,
  now = Date.now(),
) {
  if (!processingStartedAt) return null
  const startedAt = Date.parse(processingStartedAt)
  if (!Number.isFinite(startedAt)) return null
  return Math.floor(Math.max(0, now - startedAt) / 60_000)
}

export function isCompanyKnowledgeStatusUpdateNotOlder(
  update: CompanyKnowledgeStatusUpdate,
  previous?: CompanyKnowledgeStatusUpdate,
  restUpdatedAt?: string,
) {
  const updatedAt = Date.parse(update.updatedAt)
  if (!Number.isFinite(updatedAt)) return false
  if (previous && Date.parse(previous.updatedAt) >= updatedAt) return false
  if (restUpdatedAt && Date.parse(restUpdatedAt) >= updatedAt) return false
  return true
}

export function applyCompanyKnowledgeStatus(
  version: CompanyKnowledgeVersion,
  update: CompanyKnowledgeStatusUpdate,
): CompanyKnowledgeVersion {
  if (
    version.id !== update.versionId ||
    !isCompanyKnowledgeStatusUpdateNotOlder(
      update,
      undefined,
      version.updatedAt,
    )
  )
    return version
  return {
    ...version,
    status: update.status,
    processingStartedAt: update.processingStartedAt,
    updatedAt: update.updatedAt,
    ...(update.searchIndexStatus !== undefined
      ? { searchIndexStatus: update.searchIndexStatus }
      : {}),
  }
}

export function formatElapsedMinutes(minutes: number) {
  if (minutes < 1) return 'Started less than a minute ago'
  if (minutes < 60) return `${minutes} min elapsed`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0
    ? `${hours} h elapsed`
    : `${hours} h ${rest} min elapsed`
}

export function companyKnowledgeQueueAhead(
  version: Pick<CompanyKnowledgeVersion, 'id' | 'status' | 'createdAt'>,
  versions: readonly Pick<CompanyKnowledgeVersion, 'id' | 'status' | 'createdAt'>[],
) {
  if (version.status !== 'UPLOADED') return null
  const created = Date.parse(version.createdAt)
  return versions.filter((other) => {
    if (other.id === version.id) return false
    if (other.status === 'PROCESSING') return true
    if (other.status !== 'UPLOADED') return false
    const otherCreated = Date.parse(other.createdAt)
    return (
      otherCreated < created || (otherCreated === created && other.id < version.id)
    )
  }).length
}

export function formatQueueAhead(ahead: number) {
  if (ahead === 0) return 'Next in line'
  return ahead === 1 ? '1 document ahead' : `${ahead} documents ahead`
}

/**
 * The version search uses, when it is not the newest one: a newer version
 * was rejected, failed or is still in review (QA M5). Versions come newest
 * first.
 */
export function olderPublishedVersion<V extends { status: string; searchIndexStatus: CompanyKnowledgeSearchIndexStatus | null }>(versions: readonly V[]): V | undefined {
  const [latest, ...older] = versions
  if (!latest || latest.status === 'PUBLISHED') return undefined
  return older.find((version) => version.status === 'PUBLISHED' && version.searchIndexStatus === 'READY')
}
