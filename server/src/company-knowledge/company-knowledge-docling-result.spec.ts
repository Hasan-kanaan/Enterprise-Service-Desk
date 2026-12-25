import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CompanyKnowledgeDoclingResultValidationError,
  parseCompanyKnowledgeDoclingResult,
} from './company-knowledge-docling-result.dto';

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

  it('rejects zero-length spans on text items', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('word', {
        bodyChildren: [{ $ref: '#/texts/0' }],
        texts: [textItem(0, 'word', { prov: [provenance([2, 2])] })],
      }),
    );

    expect(result.provenanceStatus).toBe('UNAVAILABLE');
    expect(result.validationIssues).toContain('PROVENANCE_INVALID');
  });

  it('accepts the empty [0, 0] span Docling asserts for tables and pictures', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('<!-- image -->', {
        bodyChildren: [{ $ref: '#/pictures/0' }, { $ref: '#/tables/0' }],
        pictures: [
          {
            self_ref: '#/pictures/0',
            parent: { $ref: '#/body' },
            label: 'picture',
            content_layer: 'body',
            children: [{ $ref: '#/texts/0' }],
            prov: [provenance([0, 0])],
          },
        ],
        tables: [
          {
            self_ref: '#/tables/0',
            parent: { $ref: '#/body' },
            label: 'table',
            prov: [provenance([0, 0], 2)],
          },
        ],
        texts: [
          textItem(0, 'Label inside the figure', {
            parentRef: '#/pictures/0',
          }),
        ],
      }),
    );

    expect(result.provenanceStatus).toBe('VERIFIED');
    expect(result.validationIssues).toEqual([]);
    expect(result.structuredDocument?.items.get('#/pictures/0')).toMatchObject({
      collection: 'pictures',
      children: ['#/texts/0'],
      provenance: [
        {
          pageNumber: 1,
          sourceCharStart: 0,
          sourceCharEnd: 0,
          sourceTextBoundsStatus: 'UNVERIFIED',
        },
      ],
      picture: {},
    });
    expect(
      result.structuredDocument?.items.get('#/tables/0')?.provenance,
    ).toMatchObject([{ pageNumber: 2, sourceCharStart: 0, sourceCharEnd: 0 }]);
  });

  it('rejects reversed spans while preserving valid non-text assertions', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/tables/0' }],
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            children: [],
            prov: [provenance([3, 1]), provenance([1, 3])],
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

  it('builds a dense table grid from cells, repeating spanned text', () => {
    const cell = (
      text: string,
      row: [number, number],
      col: [number, number],
    ) => ({
      text,
      start_row_offset_idx: row[0],
      end_row_offset_idx: row[1],
      start_col_offset_idx: col[0],
      end_col_offset_idx: col[1],
    });
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/tables/0' }],
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            prov: [provenance([0, 0])],
            data: {
              num_rows: 2,
              num_cols: 2,
              table_cells: [
                cell('Owner', [0, 1], [0, 2]),
                cell('IT', [1, 2], [0, 1]),
              ],
            },
          },
        ],
      }),
    );

    expect(result.structuredDocument?.items.get('#/tables/0')?.table).toEqual({
      rows: [
        ['Owner', 'Owner'],
        ['IT', ''],
      ],
    });
    expect(result.validationIssues).toEqual([]);
  });

  it.each([
    [
      'cells outside the grid',
      {
        num_rows: 1,
        num_cols: 1,
        table_cells: [
          {
            text: 'x',
            start_row_offset_idx: 0,
            end_row_offset_idx: 2,
            start_col_offset_idx: 0,
            end_col_offset_idx: 1,
          },
        ],
      },
    ],
    ['a missing cell list', { num_rows: 1, num_cols: 1 }],
    ['an oversized grid', { num_rows: 1000, num_cols: 1000, table_cells: [] }],
  ])('drops table data with %s', (_label, data) => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/tables/0' }],
        tables: [
          {
            self_ref: '#/tables/0',
            label: 'table',
            prov: [provenance([0, 0])],
            data,
          },
        ],
      }),
    );

    expect(
      result.structuredDocument?.items.get('#/tables/0')?.table,
    ).toBeUndefined();
    expect(result.validationIssues).toContain('TABLE_DATA_INVALID');
  });

  it.each([
    [
      'meta',
      {
        meta: {
          description: { text: ' A bar chart of tickets. ', created_by: 'm' },
          classification: { predictions: [{ class_name: 'bar_chart' }] },
        },
      },
    ],
    [
      'legacy annotations',
      {
        annotations: [
          {
            kind: 'classification',
            predicted_classes: [{ class_name: 'bar_chart', confidence: 0.9 }],
          },
          {
            kind: 'description',
            text: 'A bar chart of tickets.',
            provenance: 'm',
          },
        ],
      },
    ],
  ])('reads picture descriptions and classes from %s', (_label, fields) => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/pictures/0' }],
        pictures: [
          {
            self_ref: '#/pictures/0',
            label: 'picture',
            prov: [provenance([0, 0])],
            ...fields,
          },
        ],
      }),
    );

    expect(
      result.structuredDocument?.items.get('#/pictures/0')?.picture,
    ).toEqual({
      description: 'A bar chart of tickets.',
      classification: 'bar_chart',
    });
  });

  it('records caption references and flags unresolved ones', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/pictures/0' }],
        pictures: [
          {
            self_ref: '#/pictures/0',
            label: 'picture',
            prov: [provenance([0, 0])],
            captions: [{ $ref: '#/texts/0' }, { $ref: '#/texts/9' }],
          },
        ],
        texts: [textItem(0, 'Figure 1. Network', { label: 'caption' })],
      }),
    );

    expect(
      result.structuredDocument?.items.get('#/pictures/0')?.captionRefs,
    ).toEqual(['#/texts/0', '#/texts/9']);
    expect(result.validationIssues).toContain('ITEM_REFERENCE_UNRESOLVED');
  });

  it('keeps the ordered-list flag on list items', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/groups/0' }],
        groups: [listGroup(['#/texts/0'])],
        texts: [{ ...listChild(0, 'Restart'), enumerated: true }],
      }),
    );

    expect(result.structuredDocument?.items.get('#/texts/0')?.enumerated).toBe(
      true,
    );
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
    expect(malformed).toMatchObject({
      markdown: 'canonical Markdown',
      structuredDocument: null,
    });
  });

  it('rejects a result without Markdown content', () => {
    expect(() => parseCompanyKnowledgeDoclingResult({})).toThrow(
      CompanyKnowledgeDoclingResultValidationError,
    );
  });

  it('reports missing body references as partial provenance', () => {
    const result = parseCompanyKnowledgeDoclingResult(
      rawResult('', {
        bodyChildren: [{ $ref: '#/texts/42' }],
        texts: [textItem(0, 'Text')],
      }),
    );

    expect(result.provenanceStatus).toBe('PARTIAL');
    expect(result.validationIssues).toContain('BODY_REFERENCE_INVALID');
    expect(result.structuredDocument?.bodyChildren).toEqual([]);
  });

  it('parses the genuine docling-serve 1.38.2 fixture', () => {
    const fixtureValue: unknown = JSON.parse(
      readFileSync(
        join(__dirname, 'fixtures', 'docling-serve-1.38.2-synthetic.json'),
        'utf8',
      ),
    );
    if (!isGenuineDoclingFixture(fixtureValue))
      throw new Error('Genuine Docling fixture is invalid');
    const result = parseCompanyKnowledgeDoclingResult(fixtureValue);

    expect(result.markdown).toBe(fixtureValue.md_content);
    expect(result.provenanceStatus).toBe('VERIFIED');
    expect(result.validationIssues).toEqual([]);
    expect(result.structuredDocument?.items.get('#/pictures/0')).toMatchObject({
      children: ['#/texts/6', '#/texts/7', '#/texts/8'],
      provenance: [{ pageNumber: 1, sourceCharStart: 0, sourceCharEnd: 0 }],
    });
    expect(result.structuredDocument?.items.get('#/tables/0')).toMatchObject({
      provenance: [{ pageNumber: 1 }],
    });
    expect(
      result.structuredDocument?.items.get('#/tables/0')?.table,
    ).toBeUndefined();
  });
});
