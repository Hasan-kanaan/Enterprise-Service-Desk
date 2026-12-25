import { join } from 'node:path';
import { companyKnowledgeDoclingConfig } from './company-knowledge-docling.config';

describe('companyKnowledgeDoclingConfig', () => {
  it('is disabled by default and exposes bounded async request timeouts', () => {
    expect(companyKnowledgeDoclingConfig({ NODE_ENV: 'development' })).toEqual({
      enabled: false,
      submissionTimeoutMs: 120_000,
      pollingTimeoutMs: 30_000,
      resultTimeoutMs: 180_000,
      pipeline: 'standard',
      pictureDescription: false,
      pictureClassification: false,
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
      pipeline: 'standard',
      pictureDescription: false,
      pictureClassification: false,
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

  it('parses the pipeline and picture enrichment options', () => {
    expect(
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_PIPELINE: 'vlm',
        COMPANY_KNOWLEDGE_DOCLING_VLM_PRESET: ' granite_docling ',
        COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION: 'true',
        COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_PRESET: 'granite_vision',
        COMPANY_KNOWLEDGE_DOCLING_PICTURE_CLASSIFICATION: 'true',
      }),
    ).toMatchObject({
      pipeline: 'vlm',
      vlmPreset: 'granite_docling',
      pictureDescription: true,
      pictureDescriptionPreset: 'granite_vision',
      pictureClassification: true,
    });
  });

  it('loads a picture description config file as minified JSON', () => {
    const readFile = jest.fn(
      () => '\uFEFF{\n  "batch_size": 2,\n  "prompt": "Describe"\n}\n',
    );

    expect(
      companyKnowledgeDoclingConfig(
        {
          COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION: 'true',
          COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_CONFIG_FILE:
            'config/docling/picture.json',
        },
        readFile,
      ).pictureDescriptionCustomConfig,
    ).toBe('{"batch_size":2,"prompt":"Describe"}');
    expect(readFile).toHaveBeenCalledWith(
      expect.stringMatching(/config[\\/]docling[\\/]picture\.json$/),
    );
  });

  it.each([
    [
      'an unreadable file',
      () => {
        throw new Error('ENOENT');
      },
      'could not be read',
    ],
    ['invalid JSON', () => '{', 'valid JSON'],
    ['a JSON array', () => '[]', 'JSON object'],
    ['an oversized file', () => `{"p":"${'x'.repeat(70_000)}"}`, '64 KiB'],
  ])(
    'rejects a picture description config file with %s',
    (_label, readFile, message) => {
      expect(() =>
        companyKnowledgeDoclingConfig(
          {
            COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION: 'true',
            COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_CONFIG_FILE: 'c.json',
          },
          readFile,
        ),
      ).toThrow(message);
    },
  );

  it('rejects conflicting or unused picture description settings', () => {
    const readFile = () => '{}';
    expect(() =>
      companyKnowledgeDoclingConfig(
        {
          COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION: 'true',
          COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_PRESET:
            'granite_vision',
          COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_CONFIG_FILE: 'c.json',
        },
        readFile,
      ),
    ).toThrow('not both');
    expect(() =>
      companyKnowledgeDoclingConfig(
        { COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_CONFIG_FILE: 'c.json' },
        readFile,
      ),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION=true');
  });

  it('ships a valid Granite Vision picture description config', () => {
    const config = companyKnowledgeDoclingConfig({
      COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION: 'true',
      COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_CONFIG_FILE: join(
        __dirname,
        '../../config/docling/granite-vision-picture-description.json',
      ),
    });
    const custom = JSON.parse(config.pictureDescriptionCustomConfig!) as {
      model_spec: { default_repo_id: string; max_new_tokens: number };
      generation_config: { max_new_tokens: number };
    };

    expect(custom.model_spec.default_repo_id).toBe(
      'ibm-granite/granite-vision-3.3-2b',
    );
    expect(custom.model_spec.max_new_tokens).toBe(200);
    expect(custom.generation_config.max_new_tokens).toBe(200);
  });

  it.each([
    ['COMPANY_KNOWLEDGE_DOCLING_PIPELINE', 'granite'],
    ['COMPANY_KNOWLEDGE_DOCLING_VLM_PRESET', 'granite docling'],
    ['COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION', 'yes'],
    ['COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_PRESET', 'a&b=c'],
    ['COMPANY_KNOWLEDGE_DOCLING_PICTURE_CLASSIFICATION', '1'],
  ])('rejects an invalid %s', (name, value) => {
    expect(() => companyKnowledgeDoclingConfig({ [name]: value })).toThrow(
      name,
    );
  });

  it.each(['999', '600001'])('rejects timeout outside bounds: %s', (value) => {
    expect(() =>
      companyKnowledgeDoclingConfig({
        COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS: value,
      }),
    ).toThrow('COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS');
  });
});
