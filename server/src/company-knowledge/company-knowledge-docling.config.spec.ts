import { companyKnowledgeDoclingConfig } from './company-knowledge-docling.config';

describe('companyKnowledgeDoclingConfig', () => {
  it('is disabled by default and exposes bounded async request timeouts', () => {
    expect(companyKnowledgeDoclingConfig({ NODE_ENV: 'development' })).toEqual({
      enabled: false,
      submissionTimeoutMs: 120_000,
      pollingTimeoutMs: 30_000,
      resultTimeoutMs: 180_000,
    });
  });

  it('requires an absolute URL when enabled and permits the local development endpoint', () => {
    expect(() =>
      companyKnowledgeDoclingConfig({
        NODE_ENV: 'development',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_BASE_URL is required');

    expect(
      companyKnowledgeDoclingConfig({
        NODE_ENV: 'development',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
        COMPANY_KNOWLEDGE_DOCLING_BASE_URL: 'http://localhost:5002',
      }),
    ).toMatchObject({
      enabled: true,
      baseUrl: 'http://localhost:5002',
    });
  });

  it.each([
    'https://user:password@docling.example',
    'https://docling.example?token=secret',
    'https://docling.example#fragment',
    'https://docling.example/api',
    'http://docling.example',
  ])('rejects unsafe or invalid deployed URLs: %s', (baseUrl) => {
    expect(() =>
      companyKnowledgeDoclingConfig({
        NODE_ENV: 'production',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
        COMPANY_KNOWLEDGE_DOCLING_BASE_URL: baseUrl,
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_BASE_URL');
  });

  it('trims an optional API key and supports explicit timeout overrides', () => {
    expect(
      companyKnowledgeDoclingConfig({
        NODE_ENV: 'production',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
        COMPANY_KNOWLEDGE_DOCLING_BASE_URL: 'https://docling.example/',
        COMPANY_KNOWLEDGE_DOCLING_API_KEY: '  private-key  ',
        COMPANY_KNOWLEDGE_DOCLING_SUBMISSION_TIMEOUT_MS: '150000',
        COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS: '45000',
        COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS: '240000',
      }),
    ).toEqual({
      enabled: true,
      baseUrl: 'https://docling.example',
      apiKey: 'private-key',
      submissionTimeoutMs: 150_000,
      pollingTimeoutMs: 45_000,
      resultTimeoutMs: 240_000,
    });
  });

  it('rejects invalid flags, unsafe API-key characters, and out-of-range timeouts', () => {
    expect(() =>
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'yes',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_ENABLED');
    expect(() =>
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_API_KEY: 'secret\r\nInjected: true',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_API_KEY');
    expect(() =>
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS: '0',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS');
  });
});
