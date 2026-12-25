import type { KeywordOnlyReason } from '@/lib/keyword-only'
import axios from 'axios'
import api from './api'
import { FileUnavailableError } from './attachments.service'
import type {
  CompanyKnowledgeAudience,
  CompanyKnowledgeDocument,
  CompanyKnowledgeList,
  CompanyKnowledgePublishResult,
  CompanyKnowledgeReview,
} from '@/types/companyKnowledge'

export async function listCompanyKnowledge(
  signal?: AbortSignal,
  page = 1,
  pageSize = 20,
  /** Title search. */
  search = '',
) {
  return (
    await api.get<CompanyKnowledgeList>('/company-knowledge/documents', {
      signal,
      params: { page, pageSize, ...(search ? { search } : {}) },
    })
  ).data
}

export type CompanyKnowledgeSearchResponse = {
  query: string
  mode: 'hybrid' | 'keyword'
  keywordOnlyReason: KeywordOnlyReason | null
  results: {
    chunkId: number
    documentTitle: string
    sectionPath: string[]
    text: string
  }[]
}

export async function searchCompanyKnowledge(query: string, signal?: AbortSignal) {
  return (
    await api.get<CompanyKnowledgeSearchResponse>('/company-knowledge/search', {
      signal,
      params: { q: query },
    })
  ).data
}

export async function uploadCompanyKnowledge(file: File, audience: CompanyKnowledgeAudience) {
  const form = new FormData()
  form.append('audience', audience)
  form.append('file', file)
  return (
    await api.post('/company-knowledge/documents', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  ).data
}

export async function setCompanyKnowledgeAudience(
  documentId: number,
  audience: CompanyKnowledgeAudience,
) {
  return (
    await api.put<{ documentId: number; audience: CompanyKnowledgeAudience }>(
      `/company-knowledge/documents/${documentId}/audience`,
      { audience },
    )
  ).data
}

export async function retryCompanyKnowledgeVersion(versionId: number) {
  return (
    await api.post(`/company-knowledge/versions/${versionId}/retry`)
  ).data
}

export async function getCompanyKnowledgeReview(
  versionId: number,
  signal?: AbortSignal,
) {
  return (
    await api.get<CompanyKnowledgeReview>(
      `/company-knowledge/versions/${versionId}/extracted-text`,
      { signal },
    )
  ).data
}

export async function saveCompanyKnowledgeRevision(
  versionId: number,
  baseRevisionId: number,
  text: string,
) {
  return (
    await api.post<CompanyKnowledgeReview>(
      `/company-knowledge/versions/${versionId}/revisions`,
      { baseRevisionId, text },
      { timeout: 60_000 },
    )
  ).data
}

export async function setCompanyKnowledgeFigureReviewed(
  versionId: number,
  revisionId: number,
  figureKey: string,
  reviewed: boolean,
) {
  return (
    await api.put<CompanyKnowledgeReview>(
      `/company-knowledge/versions/${versionId}/revisions/${revisionId}/figures/${encodeURIComponent(figureKey)}/review`,
      { reviewed },
    )
  ).data
}

export async function downloadCompanyKnowledgeOriginal(
  versionId: number,
  signal?: AbortSignal,
) {
  try {
    return (
      await api.get<ArrayBuffer>(
        `/company-knowledge/versions/${versionId}/download`,
        { signal, responseType: 'arraybuffer', timeout: 120_000 },
      )
    ).data
  } catch (failure) {
    if (axios.isAxiosError(failure) && failure.response?.status === 404)
      throw new FileUnavailableError({ cause: failure })
    throw failure
  }
}

export async function getCompanyKnowledgeDocument(
  documentId: number,
  signal?: AbortSignal,
) {
  return (
    await api.get<CompanyKnowledgeDocument>(
      `/company-knowledge/documents/${documentId}`,
      { signal },
    )
  ).data
}

export async function publishCompanyKnowledgeVersion(
  versionId: number,
  revisionId: number,
) {
  return (
    await api.post<CompanyKnowledgePublishResult>(
      `/company-knowledge/versions/${versionId}/publish`,
      { revisionId },
      { timeout: 60_000 },
    )
  ).data
}

export async function rejectCompanyKnowledgeVersion(
  versionId: number,
  reason: string,
) {
  return (
    await api.post<{ versionId: number; status: 'REJECTED' }>(
      `/company-knowledge/versions/${versionId}/reject`,
      { reason },
    )
  ).data
}

export async function retryCompanyKnowledgeSearchIndex(versionId: number) {
  return (
    await api.post<{ versionId: number; searchIndexStatus: 'PENDING' }>(
      `/company-knowledge/versions/${versionId}/search-index/retry`,
    )
  ).data
}

export async function uploadCompanyKnowledgeVersion(
  documentId: number,
  file: File,
) {
  const form = new FormData()
  form.append('file', file)
  return (
    await api.post(`/company-knowledge/documents/${documentId}/versions`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  ).data
}
