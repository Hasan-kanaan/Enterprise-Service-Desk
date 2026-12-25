import type { CompanyKnowledgeDoclingResult } from './company-knowledge-docling-result.dto';

export const COMPANY_KNOWLEDGE_DOCLING_TASK_PORT =
  'COMPANY_KNOWLEDGE_DOCLING_TASK_PORT';

export type CompanyKnowledgeDoclingTaskStatus =
  'PENDING' | 'SUCCEEDED' | 'FAILED';

export function isDefiniteDoclingSubmissionRejection(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'submissionOutcomeUnknown' in error &&
    error.submissionOutcomeUnknown === false
  );
}

export interface CompanyKnowledgeDoclingTaskPort {
  submit(storageKey: string): Promise<string>;
  poll(taskId: string): Promise<CompanyKnowledgeDoclingTaskStatus>;
  getResult(taskId: string): Promise<CompanyKnowledgeDoclingResult>;
}
