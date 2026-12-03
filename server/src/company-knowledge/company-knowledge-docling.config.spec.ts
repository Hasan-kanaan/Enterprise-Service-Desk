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

  it.each(['\nhttps://docling.example', 'https://docling.example\t'])(
    'rejects raw control characters in the base URL: %s',
    (baseUrl) => {
      expect(() =>
        companyKnowledgeDoclingConfig({
          NODE_ENV: 'production',
          COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
          COMPANY_KNOWLEDGE_DOCLING_BASE_URL: baseUrl,
        }),
      ).toThrow(
        'COMPANY_KNOWLEDGE_DOCLING_BASE_URL contains invalid characters',
      );
    },
  );

  it('trims ordinary surrounding whitespace from URL and API key', () => {
    expect(
      companyKnowledgeDoclingConfig({
        NODE_ENV: 'production',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
        COMPANY_KNOWLEDGE_DOCLING_BASE_URL: '  https://docling.example/  ',
        COMPANY_KNOWLEDGE_DOCLING_API_KEY: '  private-key  ',
      }),
    ).toEqual({
      enabled: true,
      baseUrl: 'https://docling.example',
      apiKey: 'private-key',
      submissionTimeoutMs: 120_000,
      pollingTimeoutMs: 30_000,
      resultTimeoutMs: 180_000,
    });
  });

  it('supports explicit timeout overrides', () => {
    expect(
      companyKnowledgeDoclingConfig({
        NODE_ENV: 'production',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
        COMPANY_KNOWLEDGE_DOCLING_BASE_URL: 'https://docling.example',
        COMPANY_KNOWLEDGE_DOCLING_SUBMISSION_TIMEOUT_MS: '150000',
        COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS: '45000',
        COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS: '240000',
      }),
    ).toMatchObject({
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
        COMPANY_KNOWLEDGE_DOCLING_API_KEY: '\tprivate-key',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_API_KEY');
    expect(() =>
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS: '0',
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS');
  });

  it('accepts both inclusive timeout bounds', () => {
    expect(
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_SUBMISSION_TIMEOUT_MS: '1000',
        COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS: '600000',
      }),
    ).toMatchObject({
      submissionTimeoutMs: 1_000,
      pollingTimeoutMs: 600_000,
    });
  });

  it.each(['999', '600001'])('rejects timeout outside bounds: %s', (value) => {
    expect(() =>
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS: value,
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS');
  });
});
