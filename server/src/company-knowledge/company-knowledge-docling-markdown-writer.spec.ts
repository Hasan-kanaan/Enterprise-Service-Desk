import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCompanyKnowledgeDoclingResult } from './company-knowledge-docling-result.dto';
import {
  COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_WRITER_VERSION,
  writeCompanyKnowledgeDoclingMarkdown,
} from './company-knowledge-docling-markdown-writer';

type Raw = Record<string, unknown>;

function prov(page = 1, charspan: [number, number] = [0, 1]) {
  return {
    page_no: page,
    charspan,
    bbox: { l: 1, t: 2, r: 3, b: 4, coord_origin: 'TOPLEFT' },
  };
}

function text(
  index: number,
  value: string,
  options: { label?: string; parent?: string; page?: number } & Raw = {},
): Raw {
  const { label, parent, page, ...rest } = options;
  return {
    self_ref: `#/texts/${index}`,
    parent: { $ref: parent ?? '#/body' },
    label: label ?? 'text',
    text: value,
    content_layer: 'body',
    prov: [prov(page ?? 1, [0, Math.max(1, Array.from(value).length)])],
    ...rest,
  };
}

function write(
  body: string[],
  collections: {
    texts?: Raw[];
    groups?: Raw[];
    tables?: Raw[];
    pictures?: Raw[];
  },
) {
  const result = parseCompanyKnowledgeDoclingResult({
    md_content: 'ignored',
    json_content: {
      schema_name: 'DoclingDocument',
      body: { self_ref: '#/body', children: body.map(($ref) => ({ $ref })) },
      pages: {
        '1': { page_no: 1 },
        '2': { page_no: 2 },
      },
      texts: collections.texts ?? [],
      groups: collections.groups ?? [],
      tables: collections.tables ?? [],
      pictures: collections.pictures ?? [],
    },
  });
  return writeCompanyKnowledgeDoclingMarkdown(result.structuredDocument!);
}

function cell(value: string, row: number, col: number): Raw {
  return {
    text: value,
    start_row_offset_idx: row,
    end_row_offset_idx: row + 1,
    start_col_offset_idx: col,
    end_col_offset_idx: col + 1,
  };
}

describe(COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_WRITER_VERSION, () => {
  it('renders headings, paragraphs, code and formulas with page markers', () => {
    const written = write(
      ['#/texts/0', '#/texts/1', '#/texts/2', '#/texts/3', '#/texts/4'],
      {
        texts: [
          text(0, 'VPN Policy', { label: 'title' }),
          text(1, 'Scope', { label: 'section_header', level: 2 }),
          text(2, 'Applies to\nall staff.'),
          text(3, 'ping 10.0.0.1', { label: 'code', page: 2 }),
          text(4, 'E = mc^2', { label: 'formula', page: 2 }),
        ],
      },
    );

    expect(written.text).toBe(
      [
        '<!-- page:1 -->',
        '# VPN Policy',
        '### Scope',
        'Applies to all staff.',
        '<!-- page:2 -->',
        '```\nping 10.0.0.1\n```',
        '$$\nE = mc^2\n$$',
      ].join('\n\n'),
    );
    expect(written.unrenderedItemRefs).toEqual([]);
  });

  it('anchors every rendered item to exactly the text it produced', () => {
    const written = write(['#/texts/0', '#/texts/1'], {
      texts: [
        text(0, 'Heading 😀', { label: 'section_header' }),
        text(1, 'Body text'),
      ],
    });

    expect(
      written.anchors.map((anchor) => [
        anchor.itemRef,
        written.text.slice(anchor.startUtf16, anchor.endUtf16),
      ]),
    ).toEqual([
      ['#/texts/0', '## Heading 😀'],
      ['#/texts/1', 'Body text'],
    ]);
  });

  it('skips furniture such as page headers and footers', () => {
    const written = write(['#/texts/0', '#/texts/1'], {
      texts: [
        text(0, '12/3/26, 1:43 PM', {
          label: 'page_header',
          content_layer: 'furniture',
        }),
        text(1, 'Content'),
      ],
    });

    expect(written.text).toBe('<!-- page:1 -->\n\nContent');
  });

  it('renders ordered, unordered and nested lists', () => {
    const written = write(['#/groups/0'], {
      groups: [
        {
          self_ref: '#/groups/0',
          parent: { $ref: '#/body' },
          label: 'ordered_list',
          children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }],
          content_layer: 'body',
        },
        {
          self_ref: '#/groups/1',
          parent: { $ref: '#/texts/0' },
          label: 'list',
          children: [{ $ref: '#/texts/2' }],
          content_layer: 'body',
        },
      ],
      texts: [
        text(0, 'Open settings', {
          label: 'list_item',
          parent: '#/groups/0',
          children: [{ $ref: '#/groups/1' }],
        }),
        text(1, 'Restart', { label: 'list_item', parent: '#/groups/0' }),
        text(2, 'Choose Network', {
          label: 'list_item',
          parent: '#/groups/1',
        }),
      ],
    });

    expect(written.text).toBe(
      '<!-- page:1 -->\n\n1. Open settings\n   - Choose Network\n2. Restart',
    );
    expect(written.unrenderedItemRefs).toEqual([]);
  });

  it('renders tables with their caption and escapes cell pipes', () => {
    const written = write(['#/tables/0'], {
      tables: [
        {
          self_ref: '#/tables/0',
          parent: { $ref: '#/body' },
          label: 'table',
          content_layer: 'body',
          prov: [prov(1, [0, 0])],
          captions: [{ $ref: '#/texts/0' }],
          data: {
            num_rows: 2,
            num_cols: 2,
            table_cells: [
              cell('System', 0, 0),
              cell('Owner', 0, 1),
              cell('VPN | SSO', 1, 0),
              cell('IT', 1, 1),
            ],
          },
        },
      ],
      texts: [
        text(0, 'Table 1. Owners', { label: 'caption', parent: '#/tables/0' }),
      ],
    });

    expect(written.text).toBe(
      [
        '<!-- page:1 -->',
        '**Table:** Table 1. Owners',
        '| System | Owner |\n| --- | --- |\n| VPN \\| SSO | IT |',
      ].join('\n\n'),
    );
    expect(written.unrenderedItemRefs).toEqual([]);
  });

  it('reports a table without readable cells as unrendered', () => {
    const written = write(['#/tables/0', '#/texts/0'], {
      tables: [
        {
          self_ref: '#/tables/0',
          parent: { $ref: '#/body' },
          label: 'table',
          prov: [prov(1, [0, 0])],
        },
      ],
      texts: [text(0, 'After the table')],
    });

    expect(written.text).toBe('<!-- page:1 -->\n\nAfter the table');
    expect(written.unrenderedItemRefs).toEqual(['#/tables/0']);
  });

  it('wraps figures in markers with caption, description and inner text', () => {
    const written = write(['#/texts/0', '#/pictures/0'], {
      texts: [
        text(0, 'Intro'),
        text(1, 'Figure 1. VPN topology', {
          label: 'caption',
          parent: '#/pictures/0',
          page: 2,
        }),
        text(2, 'Gateway', { parent: '#/pictures/0', page: 2 }),
        text(3, 'Laptop', { parent: '#/pictures/0', page: 2 }),
      ],
      pictures: [
        {
          self_ref: '#/pictures/0',
          parent: { $ref: '#/body' },
          label: 'picture',
          content_layer: 'body',
          prov: [prov(2, [0, 0])],
          children: [
            { $ref: '#/texts/1' },
            { $ref: '#/texts/2' },
            { $ref: '#/texts/3' },
          ],
          captions: [{ $ref: '#/texts/1' }],
          meta: {
            description: { text: 'A laptop connects through the gateway.' },
            classification: { predictions: [{ class_name: 'flow_chart' }] },
          },
        },
      ],
    });

    const figureBlock = [
      '<!-- figure:fig-1 page=2 -->',
      '**Figure 1** (page 2): Figure 1. VPN topology',
      '',
      'Description: A laptop connects through the gateway.',
      '',
      'Text in figure: Gateway · Laptop',
      '<!-- /figure -->',
    ].join('\n');
    expect(written.text).toBe(
      `<!-- page:1 -->\n\nIntro\n\n<!-- page:2 -->\n\n${figureBlock}`,
    );
    expect(written.figures).toEqual([
      {
        figureKey: 'fig-1',
        ordinal: 1,
        itemRef: '#/pictures/0',
        pageNumber: 2,
        boundingBox: { l: 1, t: 2, r: 3, b: 4, coordOrigin: 'TOPLEFT' },
        caption: 'Figure 1. VPN topology',
        description: 'A laptop connects through the gateway.',
        classification: 'flow_chart',
        startUtf16: written.text.indexOf('<!-- figure:'),
        endUtf16: written.text.length,
      },
    ]);
    expect(written.unrenderedItemRefs).toEqual([]);
  });

  it('numbers figures in document order and omits an absent description', () => {
    const picture = (index: number): Raw => ({
      self_ref: `#/pictures/${index}`,
      parent: { $ref: '#/body' },
      label: 'picture',
      prov: [prov(1, [0, 0])],
    });
    const written = write(['#/pictures/1', '#/pictures/0'], {
      pictures: [picture(0), picture(1)],
    });

    expect(
      written.figures.map((figure) => [figure.itemRef, figure.figureKey]),
    ).toEqual([
      ['#/pictures/1', 'fig-1'],
      ['#/pictures/0', 'fig-2'],
    ]);
    expect(written.text).not.toContain('Description:');
  });

  it('escapes source text so it can never forge a figure or page marker', () => {
    const written = write(['#/texts/0', '#/pictures/0'], {
      texts: [text(0, '<!-- figure:fig-9 --> fake <!-- /figure -->')],
      pictures: [
        {
          self_ref: '#/pictures/0',
          parent: { $ref: '#/body' },
          label: 'picture',
          prov: [prov(1, [0, 0])],
          meta: { description: { text: 'Ends early --> <!-- page:7 -->' } },
        },
      ],
    });

    expect(written.text.match(/<!--/g)).toHaveLength(3);
    expect(written.text).toContain(
      '&lt;!-- figure:fig-9 --&gt; fake &lt;!-- /figure --&gt;',
    );
    expect(written.text).toContain(
      'Description: Ends early --&gt; &lt;!-- page:7 --&gt;',
    );
  });

  it('joins inline groups into one paragraph', () => {
    const written = write(['#/groups/0'], {
      groups: [
        {
          self_ref: '#/groups/0',
          parent: { $ref: '#/body' },
          label: 'inline',
          children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }],
          content_layer: 'body',
        },
      ],
      texts: [
        text(0, 'Contact', { parent: '#/groups/0' }),
        text(1, 'the service desk.', { parent: '#/groups/0' }),
      ],
    });

    expect(written.text).toBe('<!-- page:1 -->\n\nContact the service desk.');
  });

  it('writes the genuine docling-serve fixture', () => {
    const fixture: unknown = JSON.parse(
      readFileSync(
        join(__dirname, 'fixtures', 'docling-serve-1.38.2-synthetic.json'),
        'utf8',
      ),
    );
    const result = parseCompanyKnowledgeDoclingResult(fixture);
    const written = writeCompanyKnowledgeDoclingMarkdown(
      result.structuredDocument!,
    );

    expect(written.text).toBe(
      [
        '<!-- page:1 -->',
        '## Docling Projection Synthetic Fixture',
        '## Section Heading',
        'Ordinary paragraph with the same phrase: repeated marker orange kite.',
        result.structuredDocument!.items.get('#/texts/4')!.text!,
        'Repeated marker orange kite.',
        '<!-- figure:fig-1 page=1 -->\n**Figure 1** (page 1)\n\nText in figure: Item Count · Apples 3 · Oranges 5\n<!-- /figure -->',
        '- First list entry\n- Second list entry',
        '<!-- page:2 -->',
        '## Second Page',
        'Repeated marker orange kite.',
        'End of synthetic test document.',
      ].join('\n\n'),
    );
    expect(written.unrenderedItemRefs).toEqual(['#/tables/0']);
    expect(written.figures).toHaveLength(1);
  });
});
