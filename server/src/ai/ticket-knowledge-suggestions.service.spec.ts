import { localLimits } from '../limits/local-limits';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { TicketVisibilityService } from '../tickets/ticket-visibility.service';
import type {
  CompanyKnowledgeSearchResult,
  CompanyKnowledgeSearchService,
} from '../company-knowledge/company-knowledge-search.service';
import { AiProviderError } from './ai-contract';
import { HelpSearchService } from '../help/help-search.service';
import { AiRateLimiter } from './ai-rate-limiter';
import { AiUnavailableException } from './ai-unavailable.exception';
import * as gemini from './gemini.provider';
import { validateKnowledgeResult } from './ticket-knowledge.contract';
import {
  TicketKnowledgeSuggestionsService,
  citeKnowledge,
  knowledgeBasis,
} from './ticket-knowledge-suggestions.service';

function passage(
  chunkId: number,
  relevance: number | null = 3,
): CompanyKnowledgeSearchResult {
  return {
    chunkId,
    documentId: 10 + chunkId,
    documentTitle: `Doc ${chunkId}`,
    versionId: 20 + chunkId,
    versionNumber: 1,
    revisionId: 30 + chunkId,
    sectionPath: ['Access'],
    text: `Passage ${chunkId}`,
    pageStart: chunkId,
    pageEnd: chunkId + 1,
    figureKeys: [],
    score: 0.03,
    keywordRank: 1,
    semanticRank: 1,
    similarity: 0.8,
    relevance,
  };
}

describe('validateKnowledgeResult', () => {
  it('accepts cited and general points and removes duplicate sources', () => {
    expect(
      validateKnowledgeResult(
        {
          summary: ' Reset the VPN profile. ',
          points: [
            { text: 'Reinstall GlobalProtect.', sources: [2, 2, 1] },
            { text: 'Restart the laptop.', sources: [] },
          ],
        },
        2,
      ),
    ).toEqual({
      summary: 'Reset the VPN profile.',
      points: [
        { text: 'Reinstall GlobalProtect.', sources: [2, 1] },
        { text: 'Restart the laptop.', sources: [] },
      ],
    });
  });

  it.each([
    ['a source outside the passages', [{ text: 'x', sources: [3] }]],
    ['a non-integer source', [{ text: 'x', sources: [1.5] }]],
    ['an empty point', [{ text: '  ', sources: [] }]],
    ['no points', []],
  ])('rejects %s', (_name, points) => {
    expect(() => validateKnowledgeResult({ summary: 'ok', points }, 2)).toThrow(
      AiProviderError,
    );
  });
});

describe('knowledgeBasis', () => {
  it('classifies answers by how many points cite knowledge', () => {
    expect(knowledgeBasis([{ text: 'a', sources: [1] }])).toBe('KNOWLEDGE');
    expect(
      knowledgeBasis([
        { text: 'a', sources: [1] },
        { text: 'b', sources: [] },
      ]),
    ).toBe('MIXED');
    expect(knowledgeBasis([{ text: 'b', sources: [] }])).toBe('GENERAL');
  });
});

describe('citeKnowledge', () => {
  it('keeps cited passages only and renumbers them by first citation', () => {
    const { points, citations } = citeKnowledge(
      {
        summary: 's',
        points: [
          { text: 'a', sources: [3] },
          { text: 'b', sources: [1, 3] },
          { text: 'c', sources: [] },
        ],
      },
      [passage(1), passage(2), passage(3)],
    );
    expect(points.map((point) => point.sources)).toEqual([[1], [2, 1], []]);
    expect(
      citations.map((c) => [c.number, 'chunkId' in c && c.chunkId]),
    ).toEqual([
      [1, 3],
      [2, 1],
    ]);
    expect(citations[0]).toMatchObject({
      documentTitle: 'Doc 3',
      sectionPath: ['Access'],
      pageStart: 3,
      pageEnd: 4,
      excerpt: 'Passage 3',
    });
  });
});

describe('TicketKnowledgeSuggestionsService', () => {
  const agent = { id: 7, role: UserRole.AGENT, sessionVersion: 1 };
  const ticket = {
    id: 5,
    title: 'VPN keeps disconnecting',
    description: 'My VPN drops every 10 minutes.',
    status: 'IN_PROGRESS',
    priority: 'HIGH',
    allRegions: false,
    allDepartments: true,
    category: { name: 'Network' },
    tags: [{ tag: { name: 'vpn' } }],
    affectedRegions: [{ region: { name: 'Riyadh' } }],
    affectedDepartments: [],
  };
  const savedRow = (data: Record<string, unknown>) => ({
    id: 1,
    ticketId: 5,
    createdAt: new Date('2026-12-06T10:00:00Z'),
    requestedBy: { id: 7, displayName: 'Agent' },
    basis: data.basis,
    summary: data.summary,
    points: data.points,
    citations: data.citations,
    feedback: [],
  });

  function makeService(
    options: {
      ticket?: Record<string, unknown> | null;
      results?: CompanyKnowledgeSearchResult[];
      reranked?: boolean;
      searchFails?: boolean;
      articles?: { id: number; title: string; body: string }[];
      helpFails?: boolean;
      adminDocuments?: number;
    } = {},
  ) {
    const create = jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(savedRow(data)),
    );
    const db = {
      $queryRaw: jest.fn(),
      user: {},
      ticket: {
        findFirst: jest
          .fn()
          .mockResolvedValue(
            options.ticket === undefined ? ticket : options.ticket,
          ),
      },
      ticketKnowledgeSuggestion: { create, findFirst: jest.fn() },
      companyKnowledgeDocument: {
        count: jest.fn().mockResolvedValue(options.adminDocuments ?? 0),
      },
    };
    const prisma = {
      $transaction: (callback: (tx: typeof db) => unknown) => callback(db),
    } as unknown as PrismaService;
    const search = jest.fn(() =>
      options.searchFails
        ? Promise.reject(new Error('db down'))
        : Promise.resolve({
            query: 'q',
            mode: 'hybrid',
            reranked: options.reranked ?? true,
            results: options.results ?? [passage(1, 3), passage(2, 1)],
          }),
    );
    const limiter = new AiRateLimiter(localLimits());
    const articlesForTicket = jest.fn(() =>
      options.helpFails
        ? Promise.reject(new Error('help down'))
        : Promise.resolve(options.articles ?? []),
    );
    const service = new TicketKnowledgeSuggestionsService(
      prisma,
      { actWhere: () => ({}) } as unknown as TicketVisibilityService,
      { search } as unknown as CompanyKnowledgeSearchService,
      limiter,
      { articlesForTicket } as unknown as HelpSearchService,
    );
    return { service, search, create, db, articlesForTicket };
  }

  let requestGemini: jest.SpyInstance;
  beforeEach(() => {
    jest
      .spyOn(
        jest.requireActual<typeof import('../prisma/transactions')>(
          '../prisma/transactions',
        ),
        'requireActiveActor',
      )
      .mockResolvedValue(undefined as never);
    requestGemini = jest.spyOn(gemini, 'requestGeminiJson');
  });
  afterEach(() => jest.restoreAllMocks());

  it('adds published help articles as sources and cites them by article', async () => {
    requestGemini.mockResolvedValue({
      summary: 'Reset the VPN profile.',
      points: [{ text: 'Follow the VPN reset article.', sources: [2] }],
    });
    const { service, articlesForTicket, create } = makeService({
      results: [passage(1, 3)],
      articles: [{ id: 42, title: 'Reset your VPN', body: 'Open the client…' }],
    });
    const { suggestion } = await service.generate(5, agent);
    expect(articlesForTicket).toHaveBeenCalledWith(
      7,
      expect.stringContaining('VPN keeps disconnecting'),
      2,
    );
    const [input] = requestGemini.mock.calls[0] as [{ passages: unknown[] }];
    expect(input.passages[1]).toEqual({
      id: 2,
      document: 'Help article: Reset your VPN',
      section: '',
      pages: null,
      text: 'Open the client…',
    });
    expect(suggestion.citations).toEqual([
      expect.objectContaining({
        number: 1,
        helpArticleId: 42,
        documentTitle: 'Reset your VPN',
      }),
    ]);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ basis: 'KNOWLEDGE' }) as unknown,
      }),
    );
  });

  it('keeps company documents when the help article search fails', async () => {
    requestGemini.mockResolvedValue({
      summary: 'Update the VPN client.',
      points: [{ text: 'Install the latest client.', sources: [1] }],
    });
    const { service } = makeService({ helpFails: true });
    const { suggestion } = await service.generate(5, agent);
    expect(suggestion.citations).toHaveLength(1);
  });

  it('searches with the ticket, sends relevant passages to Gemini and saves the answer', async () => {
    requestGemini.mockResolvedValue({
      summary: 'Update the VPN client.',
      points: [
        { text: 'Install the latest GlobalProtect.', sources: [1] },
        { text: 'Check Wi-Fi power saving.', sources: [] },
      ],
    });
    const { service, search, create } = makeService();
    const { suggestion } = await service.generate(5, agent);

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining('VPN keeps disconnecting') as string,
        hybridWords: 'ranked',
        audiences: ['EVERYONE', 'SUPPORT'],
      }),
    );
    const [input] = requestGemini.mock.calls[0] as [
      { ticket: Record<string, unknown>; passages: unknown[] },
    ];
    expect(input.passages).toEqual([
      {
        id: 1,
        document: 'Doc 1',
        section: 'Access',
        pages: '1-2',
        text: 'Passage 1',
      },
    ]);
    expect(input.ticket).toMatchObject({
      category: 'Network',
      tags: ['vpn'],
      regions: ['Riyadh'],
      departments: ['All departments'],
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ticketId: 5,
          requestedById: 7,
          basis: 'MIXED',
          promptVersion: 'knowledge-v4',
        }) as unknown,
      }),
    );
    expect(suggestion).toMatchObject({
      basis: 'MIXED',
      points: [
        { text: 'Install the latest GlobalProtect.', sources: [1] },
        { text: 'Check Wi-Fi power saving.', sources: [] },
      ],
      citations: [{ number: 1, chunkId: 1, documentTitle: 'Doc 1' }],
      createdAt: '2026-12-06T10:00:00.000Z',
    });
  });

  describe('language', () => {
    const englishTicket = {
      ...ticket,
      title: 'My scanner shows an error',
      description: 'When I try to email the PDF, nothing comes through.',
    };
    const spanish = {
      summary:
        'El problema suele estar relacionado con la cuenta de servicio o la configuración del escáner.',
      points: [
        { text: 'Verifique si el token MFA ha caducado.', sources: [1] },
      ],
    };
    const english = {
      summary: 'The token of the service account has probably expired.',
      points: [
        { text: 'Renew the token and update the scanner.', sources: [1] },
      ],
    };

    it('asks once more when an English ticket gets another language', async () => {
      requestGemini
        .mockResolvedValueOnce(spanish)
        .mockResolvedValueOnce(english);
      const { service } = makeService({ ticket: englishTicket });
      const { suggestion } = await service.generate(5, agent);
      expect(suggestion.summary).toBe(english.summary);
      expect(requestGemini).toHaveBeenCalledTimes(2);
      expect((requestGemini.mock.calls[0] as [unknown, string])[1]).toContain(
        'The ticket is in English',
      );
    });

    it('keeps the first answer when the second try fails', async () => {
      requestGemini
        .mockResolvedValueOnce(spanish)
        .mockRejectedValue(new AiProviderError('rejected'));
      const { service } = makeService({ ticket: englishTicket });
      const { suggestion } = await service.generate(5, agent);
      expect(suggestion.summary).toBe(spanish.summary);
    });

    it('leaves the answer to a ticket in another language alone', async () => {
      requestGemini.mockResolvedValue(spanish);
      const { service } = makeService({
        ticket: {
          ...ticket,
          title: 'El escáner no funciona',
          description: 'No puedo enviar el PDF por correo.',
        },
      });
      await service.generate(5, agent);
      expect(requestGemini).toHaveBeenCalledTimes(1);
      expect((requestGemini.mock.calls[0] as [unknown, string])[1]).toContain(
        'Answer in the language of the ticket',
      );
    });
  });

  it('saves nothing when a cited document became admins only meanwhile', async () => {
    requestGemini.mockResolvedValue({
      summary: 'Update the VPN client.',
      points: [{ text: 'Install the latest client.', sources: [1] }],
    });
    const { service, create } = makeService({ adminDocuments: 1 });
    await expect(service.generate(5, agent)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });

  it('answers with general advice when no knowledge is relevant', async () => {
    requestGemini.mockResolvedValue({
      summary: 'General steps.',
      points: [{ text: 'Restart the router.', sources: [] }],
    });
    const { service } = makeService({ results: [passage(1, 1)] });
    const { suggestion } = await service.generate(5, agent);
    const [input] = requestGemini.mock.calls[0] as [{ passages: unknown[] }];
    expect(input.passages).toEqual([]);
    expect(suggestion).toMatchObject({ basis: 'GENERAL', citations: [] });
  });

  it('uses the top unranked passages when reranking was unavailable', async () => {
    requestGemini.mockResolvedValue({
      summary: 's',
      points: [{ text: 'p', sources: [1] }],
    });
    const results = [1, 2, 3, 4, 5].map((id) => passage(id, null));
    const { service } = makeService({ results, reranked: false });
    await service.generate(5, agent);
    const [input] = requestGemini.mock.calls[0] as [{ passages: unknown[] }];
    expect(input.passages).toHaveLength(4);
  });

  it.each([
    ['an employee', { id: 99, role: UserRole.EMPLOYEE }],
    ['an admin', { id: 7, role: UserRole.ADMIN }],
  ])('forbids %s', async (_name, actor) => {
    const { service } = makeService();
    await expect(service.generate(5, actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.latest(5, actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it.each([
    ['another agent', { id: 99, role: UserRole.AGENT }],
    ['any manager', { id: 8, role: UserRole.MANAGER }],
  ])('lets %s generate', async (_name, actor) => {
    requestGemini.mockResolvedValue({
      summary: 's',
      points: [{ text: 'p', sources: [] }],
    });
    const { service } = makeService();
    await expect(service.generate(5, actor)).resolves.toBeDefined();
  });

  it('reports a ticket the actor cannot see as not found', async () => {
    const { service } = makeService({ ticket: null });
    await expect(service.generate(5, agent)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses closed tickets without calling search or Gemini', async () => {
    const { service, search } = makeService({
      ticket: { ...ticket, status: 'RESOLVED' },
    });
    await expect(service.generate(5, agent)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(search).not.toHaveBeenCalled();
    expect(requestGemini).not.toHaveBeenCalled();
  });

  it('reports AI as unavailable when search or Gemini fails, saving nothing', async () => {
    const failing = makeService({ searchFails: true });
    await expect(failing.service.generate(5, agent)).rejects.toBeInstanceOf(
      AiUnavailableException,
    );

    requestGemini.mockResolvedValue({ summary: 's', points: [] });
    const invalid = makeService();
    await expect(invalid.service.generate(5, agent)).rejects.toBeInstanceOf(
      AiUnavailableException,
    );
    expect(invalid.create).not.toHaveBeenCalled();
  });
});
