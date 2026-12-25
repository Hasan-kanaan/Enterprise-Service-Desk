export type CompanyKnowledgeAudience = 'EVERYONE' | 'SUPPORT' | 'ADMINS'

export type CompanyKnowledgeVersionStatus =
  | 'UPLOADED'
  | 'PROCESSING'
  | 'READY_FOR_REVIEW'
  | 'PUBLISHED'
  | 'DEACTIVATED'
  | 'FAILED'
  | 'REJECTED'

export type CompanyKnowledgeSearchIndexStatus = 'PENDING' | 'READY' | 'FAILED'

export type CompanyKnowledgeStatusUpdate = {
  documentId: number
  versionId: number
  status: CompanyKnowledgeVersionStatus
  stage: string | null
  processingStartedAt: string | null
  updatedAt: string
  searchIndexStatus?: CompanyKnowledgeSearchIndexStatus | null
}

export type CompanyKnowledgeVersion = {
  id: number
  versionNumber: number
  originalName: string
  contentType: string
  byteSize: number
  status: CompanyKnowledgeVersionStatus
  processingError: string | null
  processingStartedAt: string | null
  searchIndexStatus: CompanyKnowledgeSearchIndexStatus | null
  searchIndexError: string | null
  searchIndexedAt: string | null
  createdAt: string
  updatedAt: string
}

export type CompanyKnowledgeDocument = {
  id: number
  title: string
  audience: CompanyKnowledgeAudience
  createdAt: string
  updatedAt: string
  _count: { versions: number }
  versions: CompanyKnowledgeVersion[]
}

export type CompanyKnowledgeQueued = Pick<CompanyKnowledgeVersion, 'id' | 'status' | 'createdAt' | 'updatedAt'>

export type CompanyKnowledgeList = {
  aiSearchSetUp?: boolean
  queue: CompanyKnowledgeQueued[]
  items: CompanyKnowledgeDocument[]
  total: number
  page: number
  pageSize: number
}

export type CompanyKnowledgeBoundingBox = {
  l: number
  t: number
  r: number
  b: number
  coordOrigin: 'TOPLEFT' | 'BOTTOMLEFT'
}

export type CompanyKnowledgePerson = { id: number; displayName: string }

export type CompanyKnowledgeFigure = {
  figureKey: string
  ordinal: number
  pageNumber: number | null
  boundingBox: CompanyKnowledgeBoundingBox | null
  caption: string | null
  classification: string | null
  generatedDescription: string | null
  description: string | null
  reviewedAt: string | null
  reviewedBy: CompanyKnowledgePerson | null
}

export type CompanyKnowledgeReview = {
  aiSearchSetUp?: boolean
  revisionId: number
  revisionNumber: number
  parentRevisionId: number | null
  text: string
  provenanceStatus: 'VERIFIED' | 'PARTIAL' | 'UNAVAILABLE'
  createdAt: string
  createdBy: CompanyKnowledgePerson | null
  version: {
    id: number
    documentId: number
    documentTitle: string
    versionNumber: number
    originalName: string
    contentType: string
    status: CompanyKnowledgeVersionStatus
  }
  publication: {
    approvedRevisionId: number | null
    approvedAt: string | null
    approvedBy: CompanyKnowledgePerson | null
    chunkCount: number
    searchIndexStatus: CompanyKnowledgeSearchIndexStatus | null
    searchIndexError: string | null
    searchIndexedAt: string | null
    rejection: {
      reason: string | null
      rejectedAt: string
      rejectedBy: CompanyKnowledgePerson
    } | null
  }
  figures: CompanyKnowledgeFigure[]
}

export type CompanyKnowledgePublishResult = {
  versionId: number
  status: 'PUBLISHED'
  approvedRevisionId: number
  chunkCount: number
  deactivatedVersionIds: number[]
}
