import {
  COMPANY_KNOWLEDGE_EMBEDDING_DIMENSIONS,
  CompanyKnowledgeEmbeddingError,
  CompanyKnowledgeEmbeddingProvider,
  companyKnowledgeDocumentEmbeddingText,
  companyKnowledgeQueryEmbeddingText,
} from './company-knowledge-embedding.provider';

const vector = (seed: number) =>
  Array.from(
    { length: COMPANY_KNOWLEDGE_EMBEDDING_DIMENSIONS },
    (_, i) => (seed + i) / 1000,
  );

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('CompanyKnowledgeEmbeddingProvider', () => {
  it('formats documents and queries with the gemini-embedding-2 prefixes', () => {
    expect(
      companyKnowledgeDocumentEmbeddingText({
        title: 'VPN Policy  >\nAccess',
        text: 'Use the client.',
      }),
    ).toBe('title: VPN Policy > Access | text: Use the client.');
    expect(companyKnowledgeQueryEmbeddingText('  how do I connect? ')).toBe(
      'task: search result | query: how do I connect?',
    );
  });

  it('batch-embeds documents at 768 dimensions with the key in a header', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const fetcher = jest.fn(
      (input: RequestInfo | URL, request?: RequestInit) => {
        url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        init = request;
        return Promise.resolve(
          json({ embeddings: [{ values: vector(1) }, { values: vector(2) }] }),
        );
      },
    );
    const provider = new CompanyKnowledgeEmbeddingProvider(fetcher, {
      GEMINI_API_KEY: 'secret-key',
    });

    const vectors = await provider.embedDocuments([
      { title: 'Doc > A', text: 'one' },
      { title: 'Doc > B', text: 'two' },
    ]);

    expect(vectors).toEqual([vector(1), vector(2)]);
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents',
    );
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('secret-key');
    expect(url).not.toContain('secret-key');
    expect(JSON.parse(init?.body as string)).toEqual({
      requests: [
        {
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text: 'title: Doc > A | text: one' }] },
          outputDimensionality: 768,
        },
        {
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text: 'title: Doc > B | text: two' }] },
          outputDimensionality: 768,
        },
      ],
    });
  });

  it('uses a configured model and is disabled without a key', () => {
    expect(
      new CompanyKnowledgeEmbeddingProvider(fetch, {
        GEMINI_API_KEY: 'k',
        COMPANY_KNOWLEDGE_EMBEDDING_MODEL: 'gemini-embedding-001',
      }).model,
    ).toBe('gemini-embedding-001');
    expect(new CompanyKnowledgeEmbeddingProvider(fetch, {}).enabled).toBe(
      false,
    );
    expect(
      () =>
        new CompanyKnowledgeEmbeddingProvider(fetch, {
          COMPANY_KNOWLEDGE_EMBEDDING_MODEL: 'models/../x',
        }).model,
    ).toThrow('COMPANY_KNOWLEDGE_EMBEDDING_MODEL');
  });

  it('reports quota errors with the retry delay Google asked for', async () => {
    const provider = new CompanyKnowledgeEmbeddingProvider(
      () =>
        Promise.resolve(
          json(
            {
              error: {
                code: 429,
                details: [
                  {
                    '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                    retryDelay: '17s',
                  },
                ],
              },
            },
            429,
          ),
        ),
      { GEMINI_API_KEY: 'k' },
    );

    await expect(provider.embedQuery('q')).rejects.toMatchObject({
      kind: 'quota',
      httpStatus: 429,
      retryAfterMs: 17_000,
    });
  });

  it.each([
    ['a wrong vector count', { embeddings: [] }],
    ['a wrong dimension', { embeddings: [{ values: [1, 2, 3] }] }],
    [
      'non-finite values',
      {
        embeddings: [{ values: vector(0).map((_, i) => (i === 0 ? null : 1)) }],
      },
    ],
  ])('rejects a response with %s', async (_label, body) => {
    const provider = new CompanyKnowledgeEmbeddingProvider(
      () => Promise.resolve(json(body)),
      { GEMINI_API_KEY: 'k' },
    );

    await expect(provider.embedQuery('q')).rejects.toMatchObject({
      kind: 'invalid',
    });
  });

  it('maps a refused key to a rejected error and network failures to unavailable', async () => {
    const refused = new CompanyKnowledgeEmbeddingProvider(
      () => Promise.resolve(json({ error: {} }, 403)),
      { GEMINI_API_KEY: 'k' },
    );
    const offline = new CompanyKnowledgeEmbeddingProvider(
      () => Promise.reject(new TypeError('fetch failed')),
      { GEMINI_API_KEY: 'k' },
    );

    await expect(refused.embedQuery('q')).rejects.toMatchObject({
      kind: 'rejected',
      httpStatus: 403,
    });
    await expect(offline.embedQuery('q')).rejects.toBeInstanceOf(
      CompanyKnowledgeEmbeddingError,
    );
    await expect(offline.embedQuery('q')).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('refuses to embed without a key or with more than 100 texts', async () => {
    await expect(
      new CompanyKnowledgeEmbeddingProvider(fetch, {}).embedQuery('q'),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(
      new CompanyKnowledgeEmbeddingProvider(fetch, {
        GEMINI_API_KEY: 'k',
      }).embedDocuments(
        Array.from({ length: 101 }, () => ({ title: 't', text: 'x' })),
      ),
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
