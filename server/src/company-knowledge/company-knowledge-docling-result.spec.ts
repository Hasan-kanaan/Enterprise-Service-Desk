import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CompanyKnowledgeDoclingResultValidationError,
  parseCompanyKnowledgeDoclingResult,
} from './company-knowledge-docling-result.dto';
import { projectCompanyKnowledgeDoclingMarkdown } from './company-knowledge-docling-markdown-projection';

type TestProvenance = {
  page_no?: number;
  charspan?: [number, number];
  bbox?: {
    l: number;
    t: number;
    r: number;
    b: number;
    coord_origin: 'TOPLEFT' | 'BOTTOMLEFT';
  };
};

function provenance(
  charspan: [number, number],
  page_no = 1,
  coord_origin: 'TOPLEFT' | 'BOTTOMLEFT' = 'TOPLEFT',
): TestProvenance {
  return {
    page_no,
    charspan,
    bbox: {
      l: 10,
      t: coord_origin === 'TOPLEFT' ? 10 : 90,
      r: 40,
      b: coord_origin === 'TOPLEFT' ? 20 : 80,
      coord_origin,
    },
  };
}

function textItem(
  index: number,
  text: string,
  options: {
    label?: string;
    prov?: TestProvenance[];
    level?: number;
    parentRef?: string;
  } = {},
) {
  const codePointLength = Array.from(text).length;
  return {
    self_ref: `#/texts/${index}`,
    parent: { $ref: options.parentRef ?? '#/body' },
    label: options.label ?? 'text',
    text,
    orig: text,
    children: [],
    content_layer: 'body',
    prov: options.prov ?? [provenance([0, codePointLength])],
    ...(options.level === undefined ? {} : { level: options.level }),
  };
}

function listGroup(childRefs: readonly string[], label = 'list') {
  return {
    self_ref: '#/groups/0',
    parent: { $ref: '#/body' },
    label,
    children: childRefs.map(($ref) => ({ $ref })),
    content_layer: 'body',
  };
}

function listChild(
  index: number,
  text: string,
  options: {
    parentRef?: string;
    omitParent?: boolean;
    prov?: TestProvenance[];
  } = {},
) {
  const { omitParent, parentRef, ...itemOptions } = options;
  const child = textItem(index, text, {
    label: 'list_item',
    parentRef: parentRef ?? '#/groups/0',
    ...itemOptions,
  });
  if (!omitParent) return child;

  const childWithoutParent: Record<string, unknown> = { ...child };
  delete childWithoutParent['parent'];
  return childWithoutParent;
}

function rawResult(
  markdown: string,
  options: {
    bodyChildren?: Array<{ $ref: string }>;
    groups?: unknown[];
    texts?: unknown[];
    pictures?: unknown[];
    tables?: unknown[];
    pages?: Record<string, unknown> | null;
    jsonContent?: unknown;
  } = {},
) {
  return {
    md_content: markdown,
    json_content:
      options.jsonContent ??
      ({
        schema_name: 'DoclingDocument',
        version: '1.0.0',
        name: 'unit-test-data',
        body: { self_ref: '#/body', children: options.bodyChildren ?? [] },
        groups: options.groups ?? [],
        texts: options.texts ?? [],
        pictures: options.pictures ?? [],
        tables: options.tables ?? [],
        pages: options.pages ?? {
          '1': { page_no: 1, size: { width: 100, height: 100 } },
          '2': { page_no: 2, size: { width: 100, height: 100 } },
        },
      } as const),
  };
}

function isGenuineDoclingFixture(
  value: unknown,
): value is { md_content: string; json_content: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'md_content' in value &&
    typeof value.md_content === 'string' &&
    'json_content' in value
  );
}

describe('Company Knowledge Docling result validation', () => {
  it('validates source spans against Python code-point length and preserves valid assertions', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('A😀B', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [
          textItem(0, 'A😀B', {
            prov: [
              provenance([1, 2]),
              provenance([2, 4]),
              provenance([2, 2]),
              provenance([-1, 1]),
              provenance([0, 1], 99),
            ],
          }),
        ],
      }),
    );

    expect(result.provenanceStatus).toBe('PARTIAL');
    expect(
      result.structuredDocument?.items.get('#/texts/0')?.provenance,
    ).toMatchObject([{ sourceCharStart: 1, sourceCharEnd: 2 }]);
    expect(result.validationIssues).toContain('PROVENANCE_INVALID');
  });

  it('marks zero-length spans unavailable instead of treating them as mappings', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('word', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'word', { prov: [provenance([2, 2])] })],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(result.provenanceStatus).toBe('UNAVAILABLE');
    expect(projection.projectionEquality).toBe('MATCH');
    expect(projection.mappingStatus).toBe('UNAVAILABLE');
    expect(projection.sourceSegments).toEqual([]);
  });

  it('preserves structurally valid provenance when source text is unavailable', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('| H |\n| - |\n| v |', {
        bodyChildren: [{ $ref: '#/tables/0' }],
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            children: [],
            prov: [provenance([0, 1])],
          },
        ],
      }),
    );

    expect(result.provenanceStatus).toBe('VERIFIED');
    const tableItem = result.structuredDocument?.items.get('#/tables/0');
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(tableItem?.kind).toBe('UNSUPPORTED');
    expect(tableItem?.provenance).toMatchObject([
      {
        sourceCharStart: 0,
        sourceCharEnd: 1,
        sourceTextBoundsStatus: 'UNVERIFIED',
      },
    ]);
    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      projectedMarkdown: null,
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 0,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 1,
        outsideScopeAssertions: 0,
      },
      sourceSegments: [],
    });
  });

  it('preserves structurally valid picture provenance without source text', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('![Image](image.png)', {
        bodyChildren: [{ $ref: '#/pictures/0' }],
        pictures: [
          {
            self_ref: '#/pictures/0',
            label: 'picture',
            content_layer: 'body',
            children: [],
            prov: [provenance([2, 5])],
          },
        ],
      }),
    );

    expect(result.provenanceStatus).toBe('VERIFIED');
    expect(
      result.structuredDocument?.items.get('#/pictures/0')?.provenance,
    ).toMatchObject([
      {
        sourceCharStart: 2,
        sourceCharEnd: 5,
        sourceTextBoundsStatus: 'UNVERIFIED',
      },
    ]);
    expect(projectCompanyKnowledgeDoclingMarkdown(result)).toMatchObject({
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 0,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 1,
        outsideScopeAssertions: 0,
      },
    });
  });

  it('keeps a picture-only body unprojectable without mapping its image placeholder', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('<!-- image -->', {
        bodyChildren: [{ $ref: '#/pictures/0' }],
        pictures: [
          {
            self_ref: '#/pictures/0',
            parent: { $ref: '#/body' },
            label: 'picture',
            content_layer: 'body',
            children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }],
            prov: [provenance([0, 0])],
          },
        ],
        texts: [
          textItem(0, 'First OCR child', { parentRef: '#/pictures/0' }),
          textItem(1, 'Second OCR child', { parentRef: '#/pictures/0' }),
        ],
        tables: [],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);
    const pictureItem = result.structuredDocument?.items.get('#/pictures/0');

    expect(result.markdown).toBe('<!-- image -->');
    expect(result.structuredDocument?.bodyChildren).toEqual(['#/pictures/0']);
    expect(result.structuredDocument?.items.has('#/tables/0')).toBe(false);
    expect(pictureItem).toMatchObject({
      kind: 'UNSUPPORTED',
      children: ['#/texts/0', '#/texts/1'],
      provenance: [],
    });
    for (const [ref, text] of [
      ['#/texts/0', 'First OCR child'],
      ['#/texts/1', 'Second OCR child'],
    ]) {
      expect(result.structuredDocument?.items.get(ref)).toMatchObject({
        kind: 'TEXT',
        parentRef: '#/pictures/0',
        text,
        provenance: [{ sourceTextBoundsStatus: 'VERIFIED' }],
      });
    }
    expect(result.validationIssues).toEqual(
      expect.arrayContaining(['PROVENANCE_INVALID', 'ITEM_PROVENANCE_MISSING']),
    );
    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      projectedMarkdown: null,
      mappingStatus: 'UNAVAILABLE',
      sourceSegments: [],
    });
  });

  it('rejects invalid structural assertions while preserving valid non-text assertions', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/tables/0' }],
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            children: [],
            prov: [provenance([0, 0]), provenance([1, 3])],
          },
        ],
      }),
    );

    expect(result.provenanceStatus).toBe('PARTIAL');
    expect(result.validationIssues).toContain('PROVENANCE_INVALID');
    expect(
      result.structuredDocument?.items.get('#/tables/0')?.provenance,
    ).toMatchObject([
      {
        sourceCharStart: 1,
        sourceCharEnd: 3,
        sourceTextBoundsStatus: 'UNVERIFIED',
      },
    ]);
  });

  it('retains the narrow source structure without original JSON fields', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('Text', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'Text')],
      }),
    );

    expect(result.provenanceStatus).toBe('VERIFIED');
    expect(JSON.stringify(result)).not.toContain('orig');
    expect(
      result.structuredDocument?.items.get('#/texts/0')?.provenance,
    ).toHaveLength(1);
  });

  it('retains Markdown when structured data is missing or malformed', () => {
    const missing = parseCompanyKnowledgeDoclingResult({
      md_content: 'canonical Markdown',
    });
    const malformed = parseCompanyKnowledgeDoclingResult(
      rawResult('canonical Markdown', {
        jsonContent: { schema_name: 'not-a-DoclingDocument' },
      }),
    );

    expect(missing).toMatchObject({
      markdown: 'canonical Markdown',
      structuredDocument: null,
      provenanceStatus: 'UNAVAILABLE',
    });
    expect(malformed.markdown).toBe('canonical Markdown');
    expect(
      projectCompanyKnowledgeDoclingMarkdown(malformed).projectionEquality,
    ).toBe('UNPROJECTABLE');
  });

  it('rejects a result without Markdown content', () => {
    expect(() => parseCompanyKnowledgeDoclingResult({})).toThrow(
      CompanyKnowledgeDoclingResultValidationError,
    );
  });

  it('does not project missing body references', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/texts/42' }],
        texts: [textItem(0, 'Text')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(result.provenanceStatus).toBe('PARTIAL');
    expect(projection.projectionEquality).toBe('UNPROJECTABLE');
    expect(projection.mappingStatus).toBe('UNAVAILABLE');
  });
});

describe('docling-markdown-projection-v1', () => {
  it('maps a partial source span to only its corresponding Markdown range', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('AlphaBeta', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'AlphaBeta', { prov: [provenance([2, 5])] })],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      provenanceStatus: 'VERIFIED',
      mappingStatus: 'VERIFIED',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 1,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 0,
        outsideScopeAssertions: 0,
      },
      sourceSegments: [
        {
          sourceCharStart: 2,
          sourceCharEnd: 5,
          markdownStartUtf16: 2,
          markdownEndUtf16: 5,
        },
      ],
    });
  });

  it('maps full code-point spans to UTF-16 output offsets for astral characters', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('A😀B', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'A😀B')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 1,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 0,
        outsideScopeAssertions: 0,
      },
    });
    expect(projection.sourceSegments).toMatchObject([
      {
        sourceCharStart: 0,
        sourceCharEnd: 3,
        markdownStartUtf16: 0,
        markdownEndUtf16: 4,
      },
    ]);
  });

  it('maps a partial astral-character span using code points then UTF-16 units', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('A😀B', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'A😀B', { prov: [provenance([1, 2])] })],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection.sourceSegments).toMatchObject([
      {
        sourceCharStart: 1,
        sourceCharEnd: 2,
        markdownStartUtf16: 1,
        markdownEndUtf16: 3,
      },
    ]);
  });

  it('maps multiple provenance assertions independently across pages', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('hello', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [
          textItem(0, 'hello', {
            prov: [
              provenance([0, 2], 1, 'TOPLEFT'),
              provenance([3, 5], 2, 'BOTTOMLEFT'),
            ],
          }),
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection.mappingStatus).toBe('VERIFIED');
    expect(projection.sourceSegments).toMatchObject([
      {
        sourceCharStart: 0,
        sourceCharEnd: 2,
        assertionIndex: 0,
        markdownStartUtf16: 0,
        markdownEndUtf16: 2,
        pageNumber: 1,
      },
      {
        sourceCharStart: 3,
        sourceCharEnd: 5,
        assertionIndex: 1,
        markdownStartUtf16: 3,
        markdownEndUtf16: 5,
        pageNumber: 2,
        boundingBox: { coordOrigin: 'BOTTOMLEFT', t: 90, b: 80 },
      },
    ]);
  });

  it('maps repeated identical text by reference and order, not searching', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('repeat\n\nrepeat', {
        bodyChildren: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }],
        texts: [
          textItem(0, 'repeat', { prov: [provenance([1, 4])] }),
          textItem(1, 'repeat', { prov: [provenance([2, 5])] }),
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection.sourceSegments).toMatchObject([
      {
        sourceItemRef: '#/texts/0',
        assertionIndex: 0,
        sourceCharStart: 1,
        markdownStartUtf16: 1,
        markdownEndUtf16: 4,
      },
      {
        sourceItemRef: '#/texts/1',
        assertionIndex: 0,
        sourceCharStart: 2,
        markdownStartUtf16: 10,
        markdownEndUtf16: 13,
      },
    ]);
  });

  it('maps text around Markdown escapes and hard-break syntax without including generated syntax', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('A\\_B  \nC', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'A_B\nC')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [
        {
          sourceCharStart: 0,
          sourceCharEnd: 1,
          markdownStartUtf16: 0,
          markdownEndUtf16: 1,
        },
        {
          sourceCharStart: 1,
          sourceCharEnd: 3,
          markdownStartUtf16: 2,
          markdownEndUtf16: 4,
        },
        {
          sourceCharStart: 3,
          sourceCharEnd: 5,
          markdownStartUtf16: 6,
          markdownEndUtf16: 8,
        },
      ],
    });
  });

  it('keeps HTML-escaped source characters unmapped and reports partial mapping', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('A&lt;B', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'A<B')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      provenanceStatus: 'VERIFIED',
      mappingStatus: 'PARTIAL',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 0,
        partiallyMappedAssertions: 1,
        unmappableAssertions: 0,
        outsideScopeAssertions: 0,
      },
      sourceSegments: [
        {
          sourceCharStart: 0,
          sourceCharEnd: 1,
          markdownStartUtf16: 0,
          markdownEndUtf16: 1,
        },
        {
          sourceCharStart: 2,
          sourceCharEnd: 3,
          markdownStartUtf16: 5,
          markdownEndUtf16: 6,
        },
      ],
    });
  });

  it('excludes heading prefixes and leaves collapsed source newlines unmapped', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('# Title\n\n## Line One Two', {
        bodyChildren: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }],
        texts: [
          textItem(0, 'Title', { label: 'title' }),
          textItem(1, 'Line One\nTwo', {
            label: 'section_header',
            level: 1,
          }),
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection.projectionEquality).toBe('MATCH');
    expect(projection.mappingStatus).toBe('PARTIAL');
    expect(projection.sourceSegments).toMatchObject([
      {
        sourceItemRef: '#/texts/0',
        markdownStartUtf16: 2,
        markdownEndUtf16: 7,
      },
      {
        sourceItemRef: '#/texts/1',
        sourceCharStart: 0,
        sourceCharEnd: 8,
        markdownStartUtf16: 12,
        markdownEndUtf16: 20,
      },
      {
        sourceItemRef: '#/texts/1',
        sourceCharStart: 9,
        sourceCharEnd: 12,
        markdownStartUtf16: 21,
        markdownEndUtf16: 24,
      },
    ]);
  });

  it('excludes code fences from the source-text mapping', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('````\nrun ``` now\n````', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'run ``` now', { label: 'code' })],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [
        {
          sourceCharStart: 0,
          sourceCharEnd: 11,
          markdownStartUtf16: 5,
          markdownEndUtf16: 16,
        },
      ],
    });
  });

  it('does not infer verified mapping from Markdown equality without provenance', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('Text', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'Text', { prov: [] })],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      provenanceStatus: 'UNAVAILABLE',
      mappingStatus: 'UNAVAILABLE',
      sourceSegments: [],
    });
  });

  it('preserves valid provenance for unsupported item types without mapping it', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('- bullet', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [
          textItem(0, 'bullet', {
            label: 'list_item',
            parentRef: '#/groups/0',
          }),
        ],
        groups: [
          {
            self_ref: '#/groups/0',
            label: 'list',
            children: [{ $ref: '#/texts/0' }],
          },
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(result.provenanceStatus).toBe('VERIFIED');
    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      provenanceStatus: 'VERIFIED',
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 0,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 1,
        outsideScopeAssertions: 0,
      },
      sourceSegments: [],
    });
  });

  it('projects ordered list children and maps only their source text', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('- First list entry\n- Second list entry', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0', '#/texts/1'])],
        texts: [
          listChild(0, 'First list entry'),
          listChild(1, 'Second list entry'),
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(result.structuredDocument?.items.get('#/texts/0')?.parentRef).toBe(
      '#/groups/0',
    );
    expect(projection).toMatchObject({
      projectedMarkdown: '- First list entry\n- Second list entry',
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      provenanceAccounting: {
        inScopeAssertions: 2,
        mappedAssertions: 2,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 0,
        outsideScopeAssertions: 0,
      },
      sourceSegments: [
        {
          sourceItemRef: '#/texts/0',
          sourceCharStart: 0,
          sourceCharEnd: 16,
          markdownStartUtf16: 2,
          markdownEndUtf16: 18,
        },
        {
          sourceItemRef: '#/texts/1',
          sourceCharStart: 0,
          sourceCharEnd: 17,
          markdownStartUtf16: 21,
          markdownEndUtf16: 38,
        },
      ],
    });
  });

  const invalidListParentCases: Array<
    [string, unknown, string | undefined, string | undefined]
  > = [
    [
      'missing',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [listChild(0, 'item', { omitParent: true })],
      }),
      undefined,
      undefined,
    ],
    [
      'malformed',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [
          {
            ...listChild(0, 'item'),
            parent: { $ref: '#/bad-reference/0' },
          },
        ],
      }),
      undefined,
      'ITEM_REFERENCE_INVALID',
    ],
    [
      'unresolved',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [listChild(0, 'item', { parentRef: '#/groups/1' })],
      }),
      '#/groups/1',
      'ITEM_REFERENCE_UNRESOLVED',
    ],
    [
      'mismatched',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [
          listGroup(['#/texts/0']),
          {
            self_ref: '#/groups/1',
            parent: { $ref: '#/body' },
            label: 'key_value_area',
            children: [],
            content_layer: 'body',
          },
        ],
        texts: [listChild(0, 'item', { parentRef: '#/groups/1' })],
      }),
      '#/groups/1',
      undefined,
    ],
  ];

  it.each(invalidListParentCases)(
    'does not project a list child with a %s parent reference',
    (_kind, input, expectedParentRef, expectedIssue) => {
      const result = parseCompanyKnowledgeDoclingResult(input);
      const projection = projectCompanyKnowledgeDoclingMarkdown(result);

      expect(result.structuredDocument?.items.get('#/texts/0')?.parentRef).toBe(
        expectedParentRef,
      );
      if (expectedIssue)
        expect(result.validationIssues).toContain(expectedIssue);
      expect(projection).toMatchObject({
        projectionEquality: 'UNPROJECTABLE',
        mappingStatus: 'UNAVAILABLE',
        sourceSegments: [],
      });
    },
  );

  it('maps repeated list text by child reference and source order', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('- repeat\n- repeat', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0', '#/texts/1'])],
        texts: [listChild(0, 'repeat'), listChild(1, 'repeat')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [
        {
          sourceItemRef: '#/texts/0',
          markdownStartUtf16: 2,
          markdownEndUtf16: 8,
        },
        {
          sourceItemRef: '#/texts/1',
          markdownStartUtf16: 11,
          markdownEndUtf16: 17,
        },
      ],
    });
  });

  it('maps astral list text using source code points and UTF-16 Markdown offsets', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('- A😀B', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [listChild(0, 'A😀B')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(result.provenanceStatus).toBe('VERIFIED');
    expect(projection).toMatchObject({
      projectedMarkdown: '- A😀B',
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [
        {
          sourceItemRef: '#/texts/0',
          sourceCharStart: 0,
          sourceCharEnd: 3,
          markdownStartUtf16: 2,
          markdownEndUtf16: 6,
        },
      ],
    });
  });

  const invalidListProvenanceCases: Array<
    [string, TestProvenance[], string[]]
  > = [
    ['missing', [], ['ITEM_PROVENANCE_MISSING']],
    [
      'malformed',
      [provenance([0, 0])],
      ['PROVENANCE_INVALID', 'ITEM_PROVENANCE_MISSING'],
    ],
  ];

  it.each(invalidListProvenanceCases)(
    'keeps list text but withholds offsets for %s child provenance',
    (_kind, invalidProvenance, expectedIssues) => {
      const result = parseCompanyKnowledgeDoclingResult(
        rawResult('- no span\n- mapped', {
          bodyChildren: [{ $ref: '#/groups/0' }],
          groups: [listGroup(['#/texts/0', '#/texts/1'])],
          texts: [
            listChild(0, 'no span', { prov: invalidProvenance }),
            listChild(1, 'mapped'),
          ],
        }),
      );
      const projection = projectCompanyKnowledgeDoclingMarkdown(result);

      expect(result.provenanceStatus).toBe('PARTIAL');
      expect(result.validationIssues).toEqual(
        expect.arrayContaining(expectedIssues),
      );
      expect(projection).toMatchObject({
        projectedMarkdown: '- no span\n- mapped',
        projectionEquality: 'MATCH',
        mappingStatus: 'PARTIAL',
        provenanceAccounting: {
          inScopeAssertions: 1,
          mappedAssertions: 1,
          partiallyMappedAssertions: 0,
          unmappableAssertions: 0,
          outsideScopeAssertions: 0,
        },
        sourceSegments: [
          {
            sourceItemRef: '#/texts/1',
            markdownStartUtf16: 12,
            markdownEndUtf16: 18,
          },
        ],
      });
      expect(
        projection.sourceSegments.some(
          (segment) => segment.sourceItemRef === '#/texts/0',
        ),
      ).toBe(false);
    },
  );

  it('preserves body order when lists are combined with headings and paragraphs', () => {
    const markdown = '## Heading\n\nBefore\n\n- same\n- same\n\nAfter';
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult(markdown, {
        bodyChildren: [
          { $ref: '#/texts/0' },
          { $ref: '#/texts/1' },
          { $ref: '#/groups/0' },
          { $ref: '#/texts/4' },
        ],
        groups: [listGroup(['#/texts/2', '#/texts/3'])],
        texts: [
          textItem(0, 'Heading', { label: 'section_header', level: 1 }),
          textItem(1, 'Before'),
          listChild(2, 'same'),
          listChild(3, 'same'),
          textItem(4, 'After'),
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectedMarkdown: markdown,
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [
        {
          sourceItemRef: '#/texts/0',
          markdownStartUtf16: 3,
          markdownEndUtf16: 10,
        },
        {
          sourceItemRef: '#/texts/1',
          markdownStartUtf16: 12,
          markdownEndUtf16: 18,
        },
        {
          sourceItemRef: '#/texts/2',
          markdownStartUtf16: 22,
          markdownEndUtf16: 26,
        },
        {
          sourceItemRef: '#/texts/3',
          markdownStartUtf16: 29,
          markdownEndUtf16: 33,
        },
        {
          sourceItemRef: '#/texts/4',
          markdownStartUtf16: 35,
          markdownEndUtf16: 40,
        },
      ],
    });
  });

  it.each([
    [
      'nested list group',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [
          listGroup(['#/groups/1']),
          {
            ...listGroup(['#/texts/0']),
            self_ref: '#/groups/1',
            parent: { $ref: '#/groups/0' },
          },
        ],
        texts: [
          textItem(0, 'item', {
            label: 'list_item',
            parentRef: '#/groups/1',
          }),
        ],
      }),
    ],
    [
      'unexpected child label',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [textItem(0, 'item', { parentRef: '#/groups/0' })],
      }),
    ],
    [
      'nested list item children',
      rawResult('- parent', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [
          {
            ...listChild(0, 'parent'),
            children: [{ $ref: '#/texts/1' }],
          },
          textItem(1, 'nested', { parentRef: '#/texts/0' }),
        ],
      }),
    ],
    [
      'duplicate child reference',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0', '#/texts/0'])],
        texts: [listChild(0, 'item')],
      }),
    ],
    [
      'ordered list label',
      rawResult('- item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'], 'ordered_list')],
        texts: [listChild(0, 'item')],
      }),
    ],
  ])('does not project %s structures', (_shape, input) => {
    const result = parseCompanyKnowledgeDoclingResult(input);
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      mappingStatus: 'UNAVAILABLE',
      sourceSegments: [],
    });
  });

  it('withholds all list offsets when a list shares the document with a table', () => {
    const listOnly = parseCompanyKnowledgeDoclingResult(
      rawResult('- list item', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [listChild(0, 'list item')],
      }),
    );
    expect(projectCompanyKnowledgeDoclingMarkdown(listOnly)).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [expect.objectContaining({ sourceItemRef: '#/texts/0' })],
    });

    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('- list item\n\n| Value |\n| --- |\n| cell |', {
        bodyChildren: [{ $ref: '#/groups/0' }, { $ref: '#/tables/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [listChild(0, 'list item')],
        tables: [
          {
            self_ref: '#/tables/0',
            parent: { $ref: '#/body' },
            label: 'table',
            content_layer: 'body',
            children: [],
            prov: [provenance([0, 1])],
          },
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(result.structuredDocument?.items.get('#/tables/0')?.kind).toBe(
      'UNSUPPORTED',
    );
    expect(
      result.structuredDocument?.items.get('#/tables/0')?.provenance[0]
        ?.sourceTextBoundsStatus,
    ).toBe('UNVERIFIED');
    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: {
        inScopeAssertions: 2,
        mappedAssertions: 0,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 2,
        outsideScopeAssertions: 0,
      },
      sourceSegments: [],
      projectedMarkdown: null,
    });
  });

  it('withholds list offsets when the rendered list differs from canonical Markdown', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('- upstream text', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [listChild(0, 'source text')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectedMarkdown: '- source text',
      projectionEquality: 'MISMATCH',
      mappingStatus: 'UNAVAILABLE',
      sourceSegments: [],
    });
  });

  it('does not verify a supported body item while valid provenance exists on furniture', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('Text', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [
          textItem(0, 'Text'),
          {
            ...textItem(1, 'Header'),
            content_layer: 'furniture',
            parent: null,
          },
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'PARTIAL',
      provenanceAccounting: {
        inScopeAssertions: 1,
        mappedAssertions: 1,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 0,
        outsideScopeAssertions: 1,
      },
    });
  });

  it('does not verify a supported item when an unsupported body item has provenance', () => {
    const textOnly = parseCompanyKnowledgeDoclingResult(
      rawResult('Text', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'Text')],
      }),
    );
    expect(projectCompanyKnowledgeDoclingMarkdown(textOnly)).toMatchObject({
      projectionEquality: 'MATCH',
      mappingStatus: 'VERIFIED',
      sourceSegments: [expect.objectContaining({ sourceItemRef: '#/texts/0' })],
    });

    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('Text', {
        bodyChildren: [{ $ref: '#/texts/0' }, { $ref: '#/tables/0' }],
        texts: [textItem(0, 'Text')],
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            content_layer: 'body',
            children: [],
            prov: [provenance([0, 3])],
          },
        ],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: {
        inScopeAssertions: 2,
        mappedAssertions: 0,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 2,
        outsideScopeAssertions: 0,
      },
      projectedMarkdown: null,
      sourceSegments: [],
    });
  });

  it('separates projection mismatch from otherwise valid source provenance', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('different upstream Markdown', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'source text')],
      }),
    );
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);

    expect(projection).toMatchObject({
      projectedMarkdown: 'source text',
      projectionEquality: 'MISMATCH',
      provenanceStatus: 'VERIFIED',
      mappingStatus: 'UNAVAILABLE',
      sourceSegments: [],
    });
    expect(
      result.structuredDocument?.items.get('#/texts/0')?.provenance,
    ).toHaveLength(1);
  });

  it('preserves genuine Docling Markdown and provenance when structures are unprojectable', () => {
    // Genuine conversion from quay.io/docling-project/docling-serve-cu130:v1.38.2;
    // runtime metadata reported docling-slim 2.142.1 and docling-core 2.104.0.
    const fixtureValue: unknown = JSON.parse(
      readFileSync(
        join(__dirname, 'fixtures', 'docling-serve-1.38.2-synthetic.json'),
        'utf8',
      ),
    );
    if (!isGenuineDoclingFixture(fixtureValue))
      throw new Error('Genuine Docling fixture is invalid');
    const fixture = fixtureValue;
    const fixtureDocument = fixture.json_content as {
      pictures: Array<Record<string, unknown>>;
      tables: Array<Record<string, unknown>>;
      texts: Array<{
        self_ref: string;
        parent: { $ref: string };
        text: string;
      }>;
    };
    const result = parseCompanyKnowledgeDoclingResult(fixture);
    const projection = projectCompanyKnowledgeDoclingMarkdown(result);
    const tableItem = result.structuredDocument?.items.get('#/tables/0');
    const pictureItem = result.structuredDocument?.items.get('#/pictures/0');

    expect(result.markdown).toBe(fixture.md_content);
    expect(result.markdown).toContain('emoji 🧪');
    expect(result.markdown).toContain('<!-- image -->');
    expect(fixtureDocument.pictures).toHaveLength(1);
    expect(fixtureDocument.pictures[0]).toMatchObject({
      self_ref: '#/pictures/0',
      children: [
        { $ref: '#/texts/6' },
        { $ref: '#/texts/7' },
        { $ref: '#/texts/8' },
      ],
      prov: [expect.objectContaining({ charspan: [0, 0] })],
    });
    expect(fixtureDocument.tables).toHaveLength(1);
    expect(fixtureDocument.tables[0]).toMatchObject({
      self_ref: '#/tables/0',
      prov: [expect.objectContaining({ charspan: [0, 0] })],
    });
    expect(fixtureDocument.tables[0]).not.toHaveProperty('children');
    expect(fixtureDocument.tables[0]).not.toHaveProperty('rows');
    expect(fixtureDocument.tables[0]).not.toHaveProperty('cells');
    expect(fixtureDocument.tables[0]).not.toHaveProperty('data');
    expect(fixtureDocument.texts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          self_ref: '#/texts/6',
          parent: { $ref: '#/pictures/0' },
          text: 'Item Count',
        }),
        expect.objectContaining({
          self_ref: '#/texts/7',
          parent: { $ref: '#/pictures/0' },
          text: 'Apples 3',
        }),
        expect.objectContaining({
          self_ref: '#/texts/8',
          parent: { $ref: '#/pictures/0' },
          text: 'Oranges 5',
        }),
      ]),
    );
    expect(result.provenanceStatus).toBe('PARTIAL');
    expect(result.validationIssues).toEqual(
      expect.arrayContaining(['PROVENANCE_INVALID', 'ITEM_PROVENANCE_MISSING']),
    );
    expect(
      result.structuredDocument?.items.get('#/texts/9')?.provenance[0],
    ).toMatchObject({
      sourceCharStart: 0,
      sourceCharEnd: 16,
      sourceTextBoundsStatus: 'VERIFIED',
    });
    expect(tableItem).toMatchObject({
      kind: 'UNSUPPORTED',
      parentRef: '#/body',
      children: [],
      provenance: [],
    });
    for (const ref of ['#/texts/6', '#/texts/7', '#/texts/8']) {
      expect(result.structuredDocument?.items.get(ref)?.parentRef).toBe(
        '#/pictures/0',
      );
    }
    expect(pictureItem).toMatchObject({
      kind: 'UNSUPPORTED',
      parentRef: '#/body',
      children: ['#/texts/6', '#/texts/7', '#/texts/8'],
      provenance: [],
    });
    expect(
      result.structuredDocument?.items.get('#/pictures/0')?.provenance,
    ).toEqual([]);
    expect(projection.sourceSegments).toEqual([]);
    expect(projection.sourceSegments).not.toContainEqual(
      expect.objectContaining({ sourceItemRef: '#/pictures/0' }),
    );
    expect(projection.sourceSegments).not.toContainEqual(
      expect.objectContaining({ sourceItemRef: '#/texts/6' }),
    );
    expect(projection.sourceSegments).not.toContainEqual(
      expect.objectContaining({ sourceItemRef: '#/texts/7' }),
    );
    expect(projection.sourceSegments).not.toContainEqual(
      expect.objectContaining({ sourceItemRef: '#/texts/8' }),
    );
    expect(projection).toMatchObject({
      projectionEquality: 'UNPROJECTABLE',
      provenanceStatus: 'PARTIAL',
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: {
        inScopeAssertions: 13,
        unmappableAssertions: 13,
        outsideScopeAssertions: 4,
      },
      sourceSegments: [],
    });
    expect(projection.projectedMarkdown).toBeNull();
  });
});
