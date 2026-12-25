import { clearModelRests } from '../ai/ai-models';
import {
  COMPANY_KNOWLEDGE_RERANK_MAX_PASSAGES,
  COMPANY_KNOWLEDGE_RERANK_PASSAGE_CHARS,
  CompanyKnowledgeRerankError,
  CompanyKnowledgeRerankProvider,
  companyKnowledgeRerankRequestBody,
  companyKnowledgeRerankScores,
} from './company-knowledge-rerank.provider';

function envelope(scores: unknown, finishReason = 'STOP') {
  return {
    candidates: [
      {
        finishReason,
        content: { parts: [{ text: JSON.stringify({ scores }) }] },
      },
    ],
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const passages = [
  { title: 'VPN Policy > Access', text: 'Use GlobalProtect.' },
  { title: 'Printers', text: 'Facilities manages printers.' },
];

describe('companyKnowledgeRerankScores', () => {
  it('returns grades in passage order whatever order the model used', () => {
    expect(
      companyKnowledgeRerankScores(
        envelope([
          { id: 2, relevance: 0 },
          { id: 1, relevance: 3 },
        ]),
        2,
      ),
    ).toEqual([3, 0]);
  });

  it.each([
    ['a missing id', [{ id: 1, relevance: 3 }]],
    [
      'a duplicate id',
      [
        { id: 1, relevance: 3 },
        { id: 1, relevance: 2 },
      ],
    ],
    [
      'an unknown id',
      [
        { id: 1, relevance: 3 },
        { id: 3, relevance: 2 },
      ],
    ],
    [
      'an out-of-range grade',
      [
        { id: 1, relevance: 4 },
        { id: 2, relevance: 0 },
      ],
    ],
    [
      'a fractional grade',
      [
        { id: 1, relevance: 1.5 },
        { id: 2, relevance: 0 },
      ],
    ],
  ])('rejects %s', (_name, scores) => {
    expect(() => companyKnowledgeRerankScores(envelope(scores), 2)).toThrow(
      CompanyKnowledgeRerankError,
    );
  });

  it('rejects an unfinished response', () => {
    let thrown: unknown;
    try {
      companyKnowledgeRerankScores(envelope([], 'MAX_TOKENS'), 0);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ kind: 'rejected' });
  });

  it('ignores thought parts', () => {
    const body = {
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              { text: 'thinking…', thought: true },
              { text: JSON.stringify({ scores: [{ id: 1, relevance: 2 }] }) },
            ],
          },
        },
      ],
    };
    expect(companyKnowledgeRerankScores(body, 1)).toEqual([2]);
  });
});

describe('companyKnowledgeRerankRequestBody', () => {
  it('numbers passages from 1 and truncates long text', () => {
    const body = JSON.parse(
      companyKnowledgeRerankRequestBody('vpn', [
        { title: ' VPN \n Policy ', text: 'x'.repeat(5_000) },
      ]),
    ) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
      generationConfig: { temperature: number };
    };
    const input = JSON.parse(body.contents[0].parts[0].text) as {
      query: string;
      passages: Array<{ id: number; title: string; text: string }>;
    };
    expect(input.query).toBe('vpn');
    expect(input.passages[0]).toMatchObject({ id: 1, title: 'VPN Policy' });
    expect(input.passages[0].text).toHaveLength(
      COMPANY_KNOWLEDGE_RERANK_PASSAGE_CHARS + 1,
    );
    expect(body.generationConfig.temperature).toBe(0);
  });
});

describe('CompanyKnowledgeRerankProvider', () => {
  it('is enabled with a Gemini key unless switched off', () => {
    expect(new CompanyKnowledgeRerankProvider(fetch, {}).enabled).toBe(false);
    expect(
      new CompanyKnowledgeRerankProvider(fetch, { GEMINI_API_KEY: 'k' })
        .enabled,
    ).toBe(true);
    expect(
      new CompanyKnowledgeRerankProvider(fetch, {
        GEMINI_API_KEY: 'k',
        COMPANY_KNOWLEDGE_RERANK_ENABLED: 'false',
      }).enabled,
    ).toBe(false);
  });

  it('rejects an invalid configured model', () => {
    expect(
      () =>
        new CompanyKnowledgeRerankProvider(fetch, {
          COMPANY_KNOWLEDGE_RERANK_MODEL: 'models/../x',
        }).model,
    ).toThrow('COMPANY_KNOWLEDGE_RERANK_MODEL is invalid');
  });

  it('posts to the configured model and returns grades', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      jsonResponse(
        envelope([
          { id: 1, relevance: 3 },
          { id: 2, relevance: 0 },
        ]),
      ),
    );
    const provider = new CompanyKnowledgeRerankProvider(fetcher, {
      GEMINI_API_KEY: ' key ',
      COMPANY_KNOWLEDGE_RERANK_MODEL: 'm-1',
    });
    await expect(provider.rerank('vpn', passages)).resolves.toEqual([3, 0]);
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/m-1:generateContent',
    );
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'key' });
    expect(init.redirect).toBe('error');
  });

  it.each([
    [429, 'quota'],
    [400, 'rejected'],
    [500, 'unavailable'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    const fetcher = jest.fn().mockResolvedValue(jsonResponse({}, status));
    const provider = new CompanyKnowledgeRerankProvider(fetcher, {
      GEMINI_API_KEY: 'key',
    });
    await expect(provider.rerank('vpn', passages)).rejects.toMatchObject({
      kind,
    });
  });

  it('asks the fallback model when the first one is at its limit', async () => {
    clearModelRests();
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(
        jsonResponse(
          envelope([
            { id: 1, relevance: 2 },
            { id: 2, relevance: 1 },
          ]),
        ),
      );
    const provider = new CompanyKnowledgeRerankProvider(fetcher, {
      GEMINI_API_KEY: 'key',
    });
    await expect(provider.rerank('vpn', passages)).resolves.toEqual([2, 1]);
    expect(
      (fetcher.mock.calls as [string][]).map(
        ([url]) => /models\/(.+):/.exec(url)?.[1],
      ),
    ).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  });

  it('does not call Gemini for no passages or too many', async () => {
    const fetcher = jest.fn();
    const provider = new CompanyKnowledgeRerankProvider(fetcher, {
      GEMINI_API_KEY: 'key',
    });
    await expect(provider.rerank('vpn', [])).resolves.toEqual([]);
    await expect(
      provider.rerank(
        'vpn',
        new Array(COMPANY_KNOWLEDGE_RERANK_MAX_PASSAGES + 1).fill(passages[0]),
      ),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
