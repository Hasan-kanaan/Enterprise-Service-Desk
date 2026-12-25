import {
  assertSameCompanyKnowledgeFigures,
  CompanyKnowledgeMarkdownMarkerError,
  figureDescriptionFromBlock,
  parseCompanyKnowledgeFigureBlocks,
} from './company-knowledge-markdown-figures';

const figure = (key: string, body: string, page = 2) =>
  `<!-- figure:${key} page=${page} -->\n${body}\n<!-- /figure -->`;

function issuesOf(run: () => unknown): readonly string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof CompanyKnowledgeMarkdownMarkerError)
      return error.issues;
    throw error;
  }
  throw new Error('Expected a marker error');
}

describe('Company Knowledge figure markers', () => {
  it('reads figure blocks with their ranges and descriptions', () => {
    const first = figure(
      'fig-1',
      '**Figure 1** (page 2): VPN topology\n\nDescription: A laptop connects.\n\nText in figure: Gateway',
    );
    const text = `<!-- page:2 -->\n\nIntro\n\n${first}\n\nAfter`;

    expect(parseCompanyKnowledgeFigureBlocks(text)).toEqual([
      {
        figureKey: 'fig-1',
        startUtf16: text.indexOf('<!-- figure:'),
        endUtf16: text.indexOf('<!-- /figure -->') + '<!-- /figure -->'.length,
        description: 'A laptop connects.',
      },
    ]);
  });

  it('keeps a multi-paragraph description and stops at the inner text', () => {
    expect(
      figureDescriptionFromBlock(
        '**Figure 2**\n\nDescription: First part.\n\nSecond part.\n\nText in figure: A · B',
      ),
    ).toBe('First part.\n\nSecond part.');
  });

  it('treats the block text as the description when the label was removed', () => {
    expect(
      figureDescriptionFromBlock(
        '**Figure 3** (page 4)\n\nA reviewer rewrote this freely.\n\nText in figure: X',
      ),
    ).toBe('A reviewer rewrote this freely.');
    expect(figureDescriptionFromBlock('**Figure 3** (page 4)')).toBeNull();
  });

  it('undoes the marker escapes in stored descriptions', () => {
    expect(
      figureDescriptionFromBlock('Description: arrow --&gt; and &lt;!-- tag'),
    ).toBe('arrow --> and <!-- tag');
  });

  it('ignores ordinary HTML comments and accepts page markers', () => {
    expect(
      parseCompanyKnowledgeFigureBlocks(
        '<!-- page:3 -->\n\n<!-- reviewer note -->\n\nText',
      ),
    ).toEqual([]);
  });

  it.each([
    [
      'an unclosed figure',
      figure('fig-1', 'x').replace('<!-- /figure -->', ''),
      'no closing marker',
    ],
    ['a stray closing marker', 'Text\n<!-- /figure -->', 'no opening marker'],
    [
      'a nested figure',
      `<!-- figure:fig-1 -->\n${figure('fig-2', 'x')}\n<!-- /figure -->`,
      'not closed before fig-2',
    ],
    [
      'a duplicated figure',
      `${figure('fig-1', 'a')}\n${figure('fig-1', 'b')}`,
      'more than once',
    ],
    ['a malformed figure marker', '<!-- figure:figure-1 -->', 'malformed'],
    ['a malformed page marker', '<!-- page:two -->', 'malformed'],
  ])('rejects %s', (_label, text, issue) => {
    expect(issuesOf(() => parseCompanyKnowledgeFigureBlocks(text))).toEqual(
      expect.arrayContaining([expect.stringContaining(issue)]),
    );
  });

  it('requires an edit to keep exactly the original figures', () => {
    const blocks = parseCompanyKnowledgeFigureBlocks(
      `${figure('fig-1', 'a')}\n${figure('fig-3', 'c')}`,
    );

    expect(() =>
      assertSameCompanyKnowledgeFigures(blocks, ['fig-1', 'fig-3']),
    ).not.toThrow();
    expect(
      issuesOf(() =>
        assertSameCompanyKnowledgeFigures(blocks, ['fig-1', 'fig-2']),
      ),
    ).toEqual([
      'Figure fig-2 is missing; keep its markers.',
      'Figure fig-3 does not exist in this document.',
    ]);
  });
});
