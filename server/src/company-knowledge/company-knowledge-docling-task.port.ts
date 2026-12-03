import type { CompanyKnowledgeDoclingResult } from './company-knowledge-docling-result.dto';

export const COMPANY_KNOWLEDGE_DOCLING_TASK_PORT =
  'COMPANY_KNOWLEDGE_DOCLING_TASK_PORT';

export type CompanyKnowledgeDoclingTaskStatus =
  'PENDING' | 'SUCCEEDED' | 'FAILED';

export interface CompanyKnowledgeDoclingTaskPort {
  submit(storageKey: string): Promise<string>;
  poll(taskId: string): Promise<CompanyKnowledgeDoclingTaskStatus>;
  getResult(taskId: string): Promise<CompanyKnowledgeDoclingResult>;
  /** @deprecated Retained until the worker is integrated with the result DTO. */
  getMarkdown(taskId: string): Promise<unknown>;
}
