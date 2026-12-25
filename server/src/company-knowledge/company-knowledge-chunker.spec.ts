import {
  chunkCompanyKnowledgeMarkdown,
  companyKnowledgeChunkerConfigHash,
  DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
} from './company-knowledge-chunker';

const small = { maxChars: 120, maxOverlapChars: 40 };

describe('Company Knowledge chunker', () => {
  it('starts a chunk at each section and records the heading path and pages', () => {
    const markdown = [
      '<!-- page:1 -->',
      '# VPN Policy',
      '## Scope',
      'Applies to all staff.',
      '<!-- page:2 -->',
      '## Access',
      '### Laptops',
      'Use the company client.',
    ].join('\n\n');

    const chunks = chunkCompanyKnowledgeMarkdown(markdown);

    expect(chunks).toMatchObject([
      {
        ordinal: 1,
        sectionPath: ['VPN Policy', 'Scope'],
        text: '# VPN Policy\n\n## Scope\n\nApplies to all staff.',
        pageStart: 1,
        pageEnd: 1,
        figureKeys: [],
      },
      {
        ordinal: 2,
        sectionPath: ['VPN Policy', 'Access', 'Laptops'],
        text: '## Access\n\n### Laptops\n\nUse the company client.',
        pageStart: 2,
        pageEnd: 2,
      },
    ]);
    for (const chunk of chunks)
      expect(markdown.slice(chunk.startUtf16, chunk.endUtf16)).toContain(
        chunk.text.split('\n\n').at(-1),
      );
  });

  it('keeps each figure block as its own chunk without markers', () => {
    const markdown = [
      '<!-- page:3 -->',
      '## Network',
      'Before the figure.',
      '<!-- figure:fig-2 page=3 -->\n**Figure 2** (page 3): Topology\n\nDescription: A laptop connects --&gt; gateway.\n<!-- /figure -->',
      'After the figure.',
    ].join('\n\n');

    const chunks = chunkCompanyKnowledgeMarkdown(markdown);

    expect(chunks.map((chunk) => chunk.text)).toEqual([
      '## Network\n\nBefore the figure.',
      '**Figure 2** (page 3): Topology\n\nDescription: A laptop connects --> gateway.',
      'After the figure.',
    ]);
    expect(chunks[1]).toMatchObject({
      sectionPath: ['Network'],
      figureKeys: ['fig-2'],
      pageStart: 3,
      pageEnd: 3,
    });
    expect(chunks.every((chunk) => !chunk.text.includes('<!--'))).toBe(true);
  });

  it('gives a figure that directly follows a heading that heading', () => {
    const chunks = chunkCompanyKnowledgeMarkdown(
      '## Diagram\n\n<!-- figure:fig-1 -->\n**Figure 1**\n\nDescription: Boxes.\n<!-- /figure -->',
    );

    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe(
      '## Diagram\n\n**Figure 1**\n\nDescription: Boxes.',
    );
  });

  it('closes full chunks and carries a short last paragraph as overlap', () => {
    const paragraphs = [
      'Alpha paragraph with enough words to matter.',
      'Beta paragraph that also carries some words.',
      'Gamma paragraph closing out the first part.',
      'Delta paragraph that starts another chunk.',
    ];
    const chunks = chunkCompanyKnowledgeMarkdown(paragraphs.join('\n\n'), {
      ...small,
      maxOverlapChars: 60,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= small.maxChars)).toBe(
      true,
    );
    const firstLast = chunks[0].text.split('\n\n').at(-1)!;
    expect(chunks[1].text.startsWith(firstLast)).toBe(true);
  });

  it('splits an oversized table by rows and repeats its header', () => {
    const rows = Array.from(
      { length: 12 },
      (_, index) => `| System ${index} | Owner ${index} |`,
    );
    const table = ['| System | Owner |', '| --- | --- |', ...rows].join('\n');

    const chunks = chunkCompanyKnowledgeMarkdown(table, small);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks)
      expect(chunk.text.startsWith('| System | Owner |\n| --- | --- |')).toBe(
        true,
      );
    expect(chunks.map((chunk) => chunk.text).join('\n')).toContain(
      '| System 11 | Owner 11 |',
    );
  });

  it('splits an oversized paragraph at sentence ends', () => {
    const paragraph = Array.from(
      { length: 10 },
      (_, index) => `Sentence number ${index} ends here.`,
    ).join(' ');

    const chunks = chunkCompanyKnowledgeMarkdown(paragraph, small);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= small.maxChars)).toBe(
      true,
    );
    expect(chunks.every((chunk) => /\.$/.test(chunk.text))).toBe(true);
  });

  it('keeps code fences whole and ignores editorial comments', () => {
    const chunks = chunkCompanyKnowledgeMarkdown(
      '<!-- reviewer: check this -->\n\n```\nping 10.0.0.1\n\nexit\n```',
    );

    expect(chunks.map((chunk) => chunk.text)).toEqual([
      '```\nping 10.0.0.1\n\nexit\n```',
    ]);
    expect(chunks[0].pageStart).toBeNull();
  });

  it('produces nothing for headings without content', () => {
    expect(chunkCompanyKnowledgeMarkdown('# Title\n\n## Empty')).toEqual([]);
  });

  it('is deterministic and versions its configuration', () => {
    const markdown = '## A\n\nOne.\n\n## B\n\nTwo.';
    expect(chunkCompanyKnowledgeMarkdown(markdown)).toEqual(
      chunkCompanyKnowledgeMarkdown(markdown),
    );
    expect(
      companyKnowledgeChunkerConfigHash(
        DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
      ),
    ).toMatch(/^[0-9a-f]{64}$/);
    expect(companyKnowledgeChunkerConfigHash(small)).not.toBe(
      companyKnowledgeChunkerConfigHash(
        DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
      ),
    );
  });
});
