import type {
  CompanyKnowledgeDoclingBoundingBox,
  CompanyKnowledgeDoclingItem,
  CompanyKnowledgeDoclingResult,
  CompanyKnowledgeDoclingStructuredDocument,
} from './company-knowledge-docling-result.dto';

export const COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_WRITER_VERSION =
  'docling-markdown-writer-v1';

export interface CompanyKnowledgeDoclingMarkdownAnchor {
  itemRef: string;
  startUtf16: number;
  endUtf16: number;
}

export interface CompanyKnowledgeDoclingWrittenFigure {
  figureKey: string;
  ordinal: number;
  itemRef: string;
  pageNumber: number | null;
  boundingBox: CompanyKnowledgeDoclingBoundingBox | null;
  caption: string | null;
  description: string | null;
  classification: string | null;
  startUtf16: number;
  endUtf16: number;
}

export interface CompanyKnowledgeDoclingMarkdownDocument {
  version: typeof COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_WRITER_VERSION;
  text: string;
  anchors: readonly CompanyKnowledgeDoclingMarkdownAnchor[];
  figures: readonly CompanyKnowledgeDoclingWrittenFigure[];
  unrenderedItemRefs: readonly string[];
}

type Document = CompanyKnowledgeDoclingStructuredDocument;

interface Fragment {
  text: string;
  anchors: CompanyKnowledgeDoclingMarkdownAnchor[];
  figures: CompanyKnowledgeDoclingWrittenFigure[];
}

interface Block extends Fragment {
  page?: number;
}

interface Context {
  document: Document;
  captionRefs: ReadonlySet<string>;
  rendered: Set<string>;
  figureCount: number;
}

const MAX_DEPTH = 128;
const SKIPPED_LAYERS = new Set([
  'furniture',
  'background',
  'invisible',
  'notes',
]);
const LIST_GROUP_LABELS = new Set(['list', 'ordered_list']);

function escapeMarkers(text: string): string {
  return text.replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;');
}

function inline(text: string): string {
  return escapeMarkers(text.replace(/\s+/g, ' ').trim());
}

function firstPage(item: CompanyKnowledgeDoclingItem): number | undefined {
  return item.provenance[0]?.pageNumber;
}

function fragment(text: string, itemRefs: readonly string[]): Fragment {
  return {
    text,
    anchors: itemRefs.map((itemRef) => ({
      itemRef,
      startUtf16: 0,
      endUtf16: text.length,
    })),
    figures: [],
  };
}

function shift<T extends { startUtf16: number; endUtf16: number }>(
  values: readonly T[],
  offset: number,
): T[] {
  return values.map((value) => ({
    ...value,
    startUtf16: value.startUtf16 + offset,
    endUtf16: value.endUtf16 + offset,
  }));
}

function join(parts: readonly Fragment[], delimiter: string): Fragment {
  const joined: Fragment = { text: '', anchors: [], figures: [] };
  for (const part of parts) {
    if (!part.text) continue;
    if (joined.text) joined.text += delimiter;
    const offset = joined.text.length;
    joined.text += part.text;
    joined.anchors.push(...shift(part.anchors, offset));
    joined.figures.push(...shift(part.figures, offset));
  }
  return joined;
}

function isRenderable(item: CompanyKnowledgeDoclingItem | undefined) {
  return item !== undefined && item.contentLayer === 'body';
}

function captionText(
  item: CompanyKnowledgeDoclingItem,
  context: Context,
): { text: string; refs: string[] } | undefined {
  const parts: string[] = [];
  const refs: string[] = [];
  for (const ref of item.captionRefs) {
    const caption = context.document.items.get(ref);
    if (!caption || typeof caption.text !== 'string') continue;
    const text = inline(caption.text);
    if (!text) continue;
    parts.push(text);
    refs.push(ref);
  }
  return parts.length > 0 ? { text: parts.join(' '), refs } : undefined;
}

function markRendered(context: Context, refs: readonly string[]) {
  for (const ref of refs) context.rendered.add(ref);
}

function renderTextItem(item: CompanyKnowledgeDoclingItem): string | undefined {
  if (typeof item.text !== 'string') return undefined;
  switch (item.label) {
    case 'title': {
      const text = inline(item.text);
      return text ? `# ${text}` : undefined;
    }
    case 'section_header': {
      const text = inline(item.text);
      const depth = Math.min((item.level ?? 1) + 1, 6);
      return text ? `${'#'.repeat(depth)} ${text}` : undefined;
    }
    case 'code': {
      if (!item.text.trim()) return undefined;
      const longestRun = Math.max(
        0,
        ...Array.from(item.text.matchAll(/`+/g), (match) => match[0].length),
      );
      const fence = '`'.repeat(Math.max(3, longestRun + 1));
      return `${fence}\n${escapeMarkers(item.text)}\n${fence}`;
    }
    case 'formula': {
      const text = escapeMarkers(item.text.trim());
      return text ? `$$\n${text}\n$$` : undefined;
    }
    case 'list_item': {
      const text = inline(item.text);
      return text ? `- ${text}` : undefined;
    }
    default: {
      const text = inline(item.text);
      return text || undefined;
    }
  }
}

function renderList(
  group: CompanyKnowledgeDoclingItem,
  context: Context,
  depth: number,
  active: ReadonlySet<string>,
  indent: string,
): Fragment | undefined {
  if (depth > MAX_DEPTH || active.has(group.ref)) return undefined;
  const nextActive = new Set(active).add(group.ref);
  const lines: Fragment[] = [];
  let number = 0;

  for (const childRef of group.children) {
    const child = context.document.items.get(childRef);
    if (!isRenderable(child)) continue;

    if (LIST_GROUP_LABELS.has(child!.label)) {
      const nested = renderList(
        child!,
        context,
        depth + 1,
        nextActive,
        `${indent}  `,
      );
      if (nested) lines.push(nested);
      continue;
    }
    if (typeof child!.text !== 'string') continue;
    const text = inline(child!.text);
    if (!text) continue;

    number += 1;
    const ordered =
      group.label === 'ordered_list' || child!.enumerated === true;
    const marker = ordered ? `${number}. ` : '- ';
    lines.push(fragment(`${indent}${marker}${text}`, [child!.ref]));
    markRendered(context, [child!.ref]);

    for (const grandchildRef of child!.children) {
      const grandchild = context.document.items.get(grandchildRef);
      if (
        !isRenderable(grandchild) ||
        !LIST_GROUP_LABELS.has(grandchild!.label)
      )
        continue;
      const nested = renderList(
        grandchild!,
        context,
        depth + 1,
        nextActive,
        `${indent}${' '.repeat(marker.length)}`,
      );
      if (nested) lines.push(nested);
    }
  }
  if (lines.length === 0) return undefined;
  markRendered(context, [group.ref]);
  return join(lines, '\n');
}

function escapeCell(text: string): string {
  return inline(text).replace(/\|/g, '\\|');
}

function renderTable(
  item: CompanyKnowledgeDoclingItem,
  context: Context,
): Fragment | undefined {
  const rows = item.table?.rows;
  const caption = captionText(item, context);
  if (!rows || rows.length === 0) {
    if (!caption) return undefined;
    markRendered(context, caption.refs);
    return fragment(`**Table:** ${caption.text}`, caption.refs);
  }

  const lines = rows.map((row) => `| ${row.map(escapeCell).join(' | ')} |`);
  lines.splice(1, 0, `| ${rows[0].map(() => '---').join(' | ')} |`);
  const table = fragment(lines.join('\n'), [item.ref]);
  markRendered(context, [item.ref]);
  if (!caption) return table;

  markRendered(context, caption.refs);
  return join(
    [fragment(`**Table:** ${caption.text}`, caption.refs), table],
    '\n\n',
  );
}

function renderFigure(
  item: CompanyKnowledgeDoclingItem,
  context: Context,
): Fragment {
  context.figureCount += 1;
  const ordinal = context.figureCount;
  const figureKey = `fig-${ordinal}`;
  const page = firstPage(item);
  const caption = captionText(item, context);
  const description = item.picture?.description
    ? escapeMarkers(item.picture.description)
    : null;

  const captionRefs = new Set(caption?.refs ?? []);
  const childRefs: string[] = [];
  const childTexts: string[] = [];
  for (const ref of item.children) {
    if (captionRefs.has(ref)) continue;
    const child = context.document.items.get(ref);
    if (!isRenderable(child) || typeof child!.text !== 'string') continue;
    const text = inline(child!.text);
    if (!text) continue;
    childRefs.push(ref);
    childTexts.push(text);
  }

  const heading = `**Figure ${ordinal}**${page === undefined ? '' : ` (page ${page})`}${caption ? `: ${caption.text}` : ''}`;
  const body = [heading];
  if (description) body.push(`Description: ${description}`);
  if (childTexts.length > 0)
    body.push(`Text in figure: ${childTexts.join(' · ')}`);

  const open = `<!-- figure:${figureKey}${page === undefined ? '' : ` page=${page}`} -->`;
  const text = `${open}\n${body.join('\n\n')}\n<!-- /figure -->`;
  const refs = [item.ref, ...(caption?.refs ?? []), ...childRefs];
  markRendered(context, refs);

  const firstProvenance = item.provenance[0];
  return {
    ...fragment(text, refs),
    figures: [
      {
        figureKey,
        ordinal,
        itemRef: item.ref,
        pageNumber: firstProvenance?.pageNumber ?? null,
        boundingBox: firstProvenance?.boundingBox ?? null,
        caption: caption?.text ?? null,
        description: item.picture?.description ?? null,
        classification: item.picture?.classification ?? null,
        startUtf16: 0,
        endUtf16: text.length,
      },
    ],
  };
}

function renderBlocks(
  ref: string,
  context: Context,
  depth: number,
  active: ReadonlySet<string>,
): Block[] {
  if (depth > MAX_DEPTH || active.has(ref)) return [];
  const item = context.document.items.get(ref);
  if (!item || SKIPPED_LAYERS.has(item.contentLayer)) return [];
  if (item.contentLayer !== 'body') return [];
  if (context.captionRefs.has(ref)) return [];

  const page = firstPage(item);
  const nextActive = new Set(active).add(ref);

  if (item.collection === 'groups') {
    if (LIST_GROUP_LABELS.has(item.label)) {
      const list = renderList(item, context, depth, active, '');
      const listPage = item.children
        .map((childRef) => context.document.items.get(childRef))
        .find((child) => child && child.provenance.length > 0);
      return list ? [{ ...list, page: listPage && firstPage(listPage) }] : [];
    }
    if (item.label === 'inline') {
      const parts: Fragment[] = [];
      let inlinePage: number | undefined;
      for (const childRef of item.children) {
        const child = context.document.items.get(childRef);
        if (!isRenderable(child) || typeof child!.text !== 'string') continue;
        const text = inline(child!.text);
        if (!text) continue;
        inlinePage ??= firstPage(child!);
        parts.push(fragment(text, [child!.ref]));
        markRendered(context, [child!.ref]);
      }
      if (parts.length === 0) return [];
      markRendered(context, [item.ref]);
      return [{ ...join(parts, ' '), page: inlinePage }];
    }
    markRendered(context, [item.ref]);
    return item.children.flatMap((childRef) =>
      renderBlocks(childRef, context, depth + 1, nextActive),
    );
  }

  if (item.collection === 'tables') {
    const table = renderTable(item, context);
    return table ? [{ ...table, page }] : [];
  }
  if (item.collection === 'pictures')
    return [{ ...renderFigure(item, context), page }];
  if (item.collection !== 'texts') return [];

  const text = renderTextItem(item);
  const blocks: Block[] = [];
  if (text !== undefined) {
    blocks.push({ ...fragment(text, [item.ref]), page });
    markRendered(context, [item.ref]);
  }
  for (const childRef of item.children)
    blocks.push(...renderBlocks(childRef, context, depth + 1, nextActive));
  return blocks;
}

export function writeCompanyKnowledgeDoclingMarkdown(
  document: Document,
): CompanyKnowledgeDoclingMarkdownDocument {
  const captionRefs = new Set<string>();
  for (const item of document.items.values())
    for (const ref of item.captionRefs) captionRefs.add(ref);

  const context: Context = {
    document,
    captionRefs,
    rendered: new Set(),
    figureCount: 0,
  };
  const blocks = document.bodyChildren.flatMap((ref) =>
    renderBlocks(ref, context, 0, new Set()),
  );

  const parts: Fragment[] = [];
  let currentPage: number | undefined;
  for (const block of blocks) {
    if (block.page !== undefined && block.page !== currentPage) {
      parts.push(fragment(`<!-- page:${block.page} -->`, []));
      currentPage = block.page;
    }
    parts.push(block);
  }
  const written = join(parts, '\n\n');

  const unrenderedItemRefs: string[] = [];
  for (const item of document.items.values())
    if (
      item.contentLayer === 'body' &&
      item.provenance.length > 0 &&
      !context.rendered.has(item.ref)
    )
      unrenderedItemRefs.push(item.ref);

  return {
    version: COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_WRITER_VERSION,
    text: written.text,
    anchors: written.anchors,
    figures: written.figures,
    unrenderedItemRefs,
  };
}

export function writeCompanyKnowledgeDoclingResultMarkdown(
  result: CompanyKnowledgeDoclingResult,
): CompanyKnowledgeDoclingMarkdownDocument | null {
  return result.structuredDocument
    ? writeCompanyKnowledgeDoclingMarkdown(result.structuredDocument)
    : null;
}
