import {
  type CompanyKnowledgeDoclingItem,
  type CompanyKnowledgeDoclingProvenance,
  type CompanyKnowledgeDoclingProvenanceStatus,
  type CompanyKnowledgeDoclingResult,
} from './company-knowledge-docling-result.dto';

export const COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_PROJECTION_VERSION =
  'docling-markdown-projection-v1';

export type CompanyKnowledgeDoclingProjectionEquality =
  'MATCH' | 'MISMATCH' | 'UNPROJECTABLE';

export type CompanyKnowledgeDoclingMarkdownMappingStatus =
  'VERIFIED' | 'PARTIAL' | 'UNAVAILABLE';

export interface CompanyKnowledgeDoclingMarkdownSourceSegment {
  sourceItemRef: string;
  assertionIndex: number;
  sourceCharStart: number;
  sourceCharEnd: number;
  pageNumber: number;
  boundingBox: CompanyKnowledgeDoclingProvenance['boundingBox'];
  markdownStartUtf16: number;
  markdownEndUtf16: number;
}

export interface CompanyKnowledgeDoclingMarkdownProjection {
  version: typeof COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_PROJECTION_VERSION;
  projectedMarkdown: string | null;
  projectionEquality: CompanyKnowledgeDoclingProjectionEquality;
  provenanceStatus: CompanyKnowledgeDoclingProvenanceStatus;
  mappingStatus: CompanyKnowledgeDoclingMarkdownMappingStatus;
  provenanceAccounting: CompanyKnowledgeDoclingProvenanceAccounting;
  sourceSegments: readonly CompanyKnowledgeDoclingMarkdownSourceSegment[];
}

export interface CompanyKnowledgeDoclingProvenanceAccounting {
  inScopeAssertions: number;
  mappedAssertions: number;
  partiallyMappedAssertions: number;
  unmappableAssertions: number;
  outsideScopeAssertions: number;
}

interface OutputUnit {
  character: string;
  sourceCodePoint?: number;
}

interface SourceOutputRange {
  start: number;
  end: number;
}

interface RenderedSourceText {
  text: string;
  sourceRanges: readonly (SourceOutputRange | undefined)[];
}

interface ProjectionFragment {
  text: string;
  sourceSegments: CompanyKnowledgeDoclingMarkdownSourceSegment[];
  mappedAssertionKeys: Set<string>;
  partiallyMappedAssertionKeys: Set<string>;
}

const STRUCTURE_ISSUES = new Set([
  'STRUCTURED_DOCUMENT_INVALID',
  'ITEM_COLLECTION_INVALID',
  'ITEM_REFERENCE_INVALID',
  'ITEM_REFERENCE_DUPLICATE',
  'ITEM_REFERENCE_UNRESOLVED',
  'ITEM_LABEL_INVALID',
  'ITEM_TEXT_INVALID',
  'ITEM_CHILDREN_INVALID',
  'ITEM_CONTENT_LAYER_INVALID',
  'ITEM_LEVEL_INVALID',
  'BODY_CHILDREN_INVALID',
  'BODY_REFERENCE_INVALID',
]);

const EMPTY_FRAGMENT: ProjectionFragment = {
  text: '',
  sourceSegments: [],
  mappedAssertionKeys: new Set(),
  partiallyMappedAssertionKeys: new Set(),
};

function provenanceAssertionKey(itemRef: string, index: number): string {
  return `${itemRef}\u0000${index}`;
}

function isImageMarkdown(text: string): boolean {
  return /!\[.*?\]\((.*?)\)/.test(text);
}

function lineBreakUnits(
  codePoints: readonly string[],
  kind: CompanyKnowledgeDoclingItem['kind'],
): OutputUnit[] {
  const units: OutputUnit[] = [];
  for (let index = 0; index < codePoints.length;) {
    const character = codePoints[index];
    if (kind === 'TEXT' && character === '\n') {
      if (codePoints[index + 1] === '\n') {
        units.push(
          { character: '\n', sourceCodePoint: index },
          { character: '\n', sourceCodePoint: index + 1 },
        );
        index += 2;
      } else {
        units.push(
          { character: ' ' },
          { character: ' ' },
          { character: '\n', sourceCodePoint: index },
        );
        index += 1;
      }
      continue;
    }
    if ((kind === 'TITLE' || kind === 'SECTION_HEADER') && character === '\n') {
      units.push({ character: ' ' });
      index += 1;
      continue;
    }
    units.push({ character, sourceCodePoint: index });
    index += 1;
  }
  return units;
}

function escapeMarkdownUnits(units: readonly OutputUnit[]): OutputUnit[] {
  const escapedUnderscores: OutputUnit[] = [];
  for (const [index, unit] of units.entries()) {
    if (
      unit.character === '_' &&
      index > 0 &&
      units[index - 1].character !== '\\'
    )
      escapedUnderscores.push({ character: '\\' });
    escapedUnderscores.push(unit);
  }

  const escapedHtml: OutputUnit[] = [];
  for (const unit of escapedUnderscores) {
    if (
      unit.character === '&' ||
      unit.character === '<' ||
      unit.character === '>'
    ) {
      const entity =
        unit.character === '&'
          ? '&amp;'
          : unit.character === '<'
            ? '&lt;'
            : '&gt;';
      for (const character of entity) escapedHtml.push({ character });
    } else escapedHtml.push(unit);
  }
  return escapedHtml;
}

function renderSourceText(
  text: string,
  kind: CompanyKnowledgeDoclingItem['kind'],
): RenderedSourceText | undefined {
  if (kind !== 'CODE' && isImageMarkdown(text)) return undefined;

  const codePoints = Array.from(text);
  const lineUnits = lineBreakUnits(codePoints, kind);
  const units = kind === 'CODE' ? lineUnits : escapeMarkdownUnits(lineUnits);
  const ranges: Array<SourceOutputRange | undefined> = Array.from(
    { length: codePoints.length },
    () => undefined,
  );
  let output = '';

  for (const unit of units) {
    const start = output.length;
    output += unit.character;
    if (unit.sourceCodePoint !== undefined) {
      const end = output.length;
      const current = ranges[unit.sourceCodePoint];
      ranges[unit.sourceCodePoint] = current
        ? {
            start: Math.min(current.start, start),
            end: Math.max(current.end, end),
          }
        : { start, end };
    }
  }

  return { text: output, sourceRanges: ranges };
}

function mapProvenance(
  item: CompanyKnowledgeDoclingItem,
  provenance: CompanyKnowledgeDoclingProvenance,
  assertionIndex: number,
  sourceRanges: readonly (SourceOutputRange | undefined)[],
  markdownOffset: number,
): {
  segments: CompanyKnowledgeDoclingMarkdownSourceSegment[];
  complete: boolean;
} {
  const segments: CompanyKnowledgeDoclingMarkdownSourceSegment[] = [];
  if (provenance.sourceTextBoundsStatus !== 'VERIFIED')
    return { segments, complete: false };

  let runStart: number | undefined;
  let runEnd: number | undefined;
  let outputStart: number | undefined;
  let outputEnd: number | undefined;
  let complete = true;

  const flush = () => {
    if (
      runStart !== undefined &&
      runEnd !== undefined &&
      outputStart !== undefined &&
      outputEnd !== undefined
    )
      segments.push({
        sourceItemRef: item.ref,
        assertionIndex,
        sourceCharStart: runStart,
        sourceCharEnd: runEnd,
        pageNumber: provenance.pageNumber,
        boundingBox: provenance.boundingBox,
        markdownStartUtf16: markdownOffset + outputStart,
        markdownEndUtf16: markdownOffset + outputEnd,
      });
    runStart = undefined;
    runEnd = undefined;
    outputStart = undefined;
    outputEnd = undefined;
  };

  for (
    let sourceCodePoint = provenance.sourceCharStart;
    sourceCodePoint < provenance.sourceCharEnd;
    sourceCodePoint += 1
  ) {
    const range = sourceRanges[sourceCodePoint];
    if (!range) {
      complete = false;
      flush();
      continue;
    }

    if (runEnd === sourceCodePoint && outputEnd === range.start) {
      runEnd = sourceCodePoint + 1;
      outputEnd = range.end;
    } else {
      flush();
      runStart = sourceCodePoint;
      runEnd = sourceCodePoint + 1;
      outputStart = range.start;
      outputEnd = range.end;
    }
  }
  flush();
  return { segments, complete };
}

function renderTextFragment(
  item: CompanyKnowledgeDoclingItem,
  text: string,
  kind: CompanyKnowledgeDoclingItem['kind'],
  prefix = '',
  suffix = '',
): ProjectionFragment | undefined {
  const renderedSourceText = renderSourceText(text, kind);
  if (!renderedSourceText) return undefined;

  const sourceSegments: CompanyKnowledgeDoclingMarkdownSourceSegment[] = [];
  const mappedAssertionKeys = new Set<string>();
  const partiallyMappedAssertionKeys = new Set<string>();
  item.provenance.forEach((provenance, index) => {
    const mapped = mapProvenance(
      item,
      provenance,
      index,
      renderedSourceText.sourceRanges,
      prefix.length,
    );
    sourceSegments.push(...mapped.segments);
    const key = provenanceAssertionKey(item.ref, index);
    if (mapped.complete) mappedAssertionKeys.add(key);
    else if (mapped.segments.length > 0) partiallyMappedAssertionKeys.add(key);
  });

  return {
    text: `${prefix}${renderedSourceText.text}${suffix}`,
    sourceSegments,
    mappedAssertionKeys,
    partiallyMappedAssertionKeys,
  };
}

function renderListGroup(
  group: CompanyKnowledgeDoclingItem,
  document: NonNullable<CompanyKnowledgeDoclingResult['structuredDocument']>,
): ProjectionFragment | undefined {
  if (
    group.label !== 'list' ||
    group.children.length === 0 ||
    group.provenance.length > 0 ||
    group.text !== undefined ||
    group.level !== undefined ||
    group.formatting ||
    group.hyperlink ||
    group.captions ||
    group.metadata
  )
    return undefined;

  const childRefs = new Set<string>();
  const fragments: ProjectionFragment[] = [];
  for (const childRef of group.children) {
    if (childRefs.has(childRef)) return undefined;
    childRefs.add(childRef);

    const item = document.items.get(childRef);
    if (
      !item ||
      item.kind !== 'UNSUPPORTED' ||
      item.label !== 'list_item' ||
      item.parentRef !== group.ref ||
      item.contentLayer !== 'body' ||
      item.children.length > 0 ||
      item.level !== undefined ||
      item.formatting ||
      item.hyperlink ||
      item.captions ||
      item.metadata ||
      typeof item.text !== 'string' ||
      item.text.length === 0 ||
      /[\r\n]/.test(item.text)
    )
      return undefined;

    const fragment = renderTextFragment(item, item.text, 'TEXT', '- ');
    if (!fragment) return undefined;
    fragments.push(fragment);
  }

  return concatenate(fragments, '\n');
}

function concatenate(
  fragments: readonly ProjectionFragment[],
  delimiter: string,
): ProjectionFragment {
  let text = '';
  const sourceSegments: CompanyKnowledgeDoclingMarkdownSourceSegment[] = [];
  const mappedAssertionKeys = new Set<string>();
  const partiallyMappedAssertionKeys = new Set<string>();

  for (const fragment of fragments) {
    for (const key of fragment.mappedAssertionKeys)
      mappedAssertionKeys.add(key);
    for (const key of fragment.partiallyMappedAssertionKeys)
      partiallyMappedAssertionKeys.add(key);
    if (!fragment.text) continue;
    if (text) text += delimiter;
    const start = text.length;
    text += fragment.text;
    sourceSegments.push(
      ...fragment.sourceSegments.map((segment) => ({
        ...segment,
        markdownStartUtf16: segment.markdownStartUtf16 + start,
        markdownEndUtf16: segment.markdownEndUtf16 + start,
      })),
    );
  }
  return {
    text,
    sourceSegments,
    mappedAssertionKeys,
    partiallyMappedAssertionKeys,
  };
}

function renderItem(
  ref: string,
  document: NonNullable<CompanyKnowledgeDoclingResult['structuredDocument']>,
  active: Set<string>,
  depth: number,
): ProjectionFragment | undefined {
  if (depth > 128 || active.has(ref)) return undefined;
  const item = document.items.get(ref);
  if (!item) return undefined;
  if (
    item.contentLayer === 'furniture' ||
    item.contentLayer === 'background' ||
    item.contentLayer === 'invisible' ||
    item.contentLayer === 'notes'
  )
    return EMPTY_FRAGMENT;
  if (item.contentLayer !== 'body') return undefined;
  if (item.kind === 'LIST_GROUP') return renderListGroup(item, document);
  if (item.kind === 'UNSUPPORTED') return undefined;

  if (item.kind === 'GROUP') {
    if (item.metadata) return undefined;
    const nextActive = new Set(active).add(ref);
    const children: ProjectionFragment[] = [];
    for (const childRef of item.children) {
      const child = renderItem(childRef, document, nextActive, depth + 1);
      if (!child) return undefined;
      children.push(child);
    }
    return concatenate(children, '\n\n');
  }

  if (
    item.children.length > 0 ||
    item.formatting ||
    item.hyperlink ||
    item.captions ||
    item.metadata ||
    typeof item.text !== 'string'
  )
    return undefined;

  let prefix = '';
  let suffix = '';
  switch (item.kind) {
    case 'TEXT':
      break;
    case 'TITLE':
      prefix = '# ';
      break;
    case 'SECTION_HEADER':
      prefix = `${'#'.repeat(Math.min((item.level ?? 1) + 1, 6))} `;
      break;
    case 'CODE': {
      const longestBacktickRun = Math.max(
        0,
        ...Array.from(item.text.matchAll(/`+/g), (match) => match[0].length),
      );
      const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1));
      prefix = `${fence}\n`;
      suffix = `\n${fence}`;
      break;
    }
    default:
      return undefined;
  }

  return renderTextFragment(item, item.text, item.kind, prefix, suffix);
}

/**
 * Scope includes valid assertions on body-layer items reachable from body.children.
 * All other item assertions are counted as outside scope and prevent full verification.
 */
function getBodyScopeRefs(
  document: NonNullable<CompanyKnowledgeDoclingResult['structuredDocument']>,
): ReadonlySet<string> {
  const refs = new Set<string>();
  const pending = [...document.bodyChildren];
  while (pending.length > 0) {
    const ref = pending.pop();
    if (ref === undefined) continue;
    if (refs.has(ref)) continue;
    refs.add(ref);
    const item = document.items.get(ref);
    if (item) pending.push(...item.children);
  }
  return refs;
}

function accountForProvenance(
  document: NonNullable<CompanyKnowledgeDoclingResult['structuredDocument']>,
  mappedAssertionKeys: ReadonlySet<string>,
  partiallyMappedAssertionKeys: ReadonlySet<string>,
  acceptMappings: boolean,
): CompanyKnowledgeDoclingProvenanceAccounting {
  const bodyScopeRefs = getBodyScopeRefs(document);
  const accounting: CompanyKnowledgeDoclingProvenanceAccounting = {
    inScopeAssertions: 0,
    mappedAssertions: 0,
    partiallyMappedAssertions: 0,
    unmappableAssertions: 0,
    outsideScopeAssertions: 0,
  };

  for (const item of document.items.values()) {
    item.provenance.forEach((_provenance, index) => {
      if (item.contentLayer !== 'body' || !bodyScopeRefs.has(item.ref)) {
        accounting.outsideScopeAssertions += 1;
        return;
      }

      accounting.inScopeAssertions += 1;
      const key = provenanceAssertionKey(item.ref, index);
      if (
        acceptMappings &&
        !partiallyMappedAssertionKeys.has(key) &&
        mappedAssertionKeys.has(key)
      ) {
        accounting.mappedAssertions += 1;
      } else if (acceptMappings && partiallyMappedAssertionKeys.has(key)) {
        accounting.partiallyMappedAssertions += 1;
      } else {
        accounting.unmappableAssertions += 1;
      }
    });
  }

  return accounting;
}

function unprojectable(
  result: CompanyKnowledgeDoclingResult,
): CompanyKnowledgeDoclingMarkdownProjection {
  const provenanceAccounting = result.structuredDocument
    ? accountForProvenance(
        result.structuredDocument,
        new Set(),
        new Set(),
        false,
      )
    : {
        inScopeAssertions: 0,
        mappedAssertions: 0,
        partiallyMappedAssertions: 0,
        unmappableAssertions: 0,
        outsideScopeAssertions: 0,
      };
  return {
    version: COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_PROJECTION_VERSION,
    projectedMarkdown: null,
    projectionEquality: 'UNPROJECTABLE',
    provenanceStatus: result.provenanceStatus,
    mappingStatus: 'UNAVAILABLE',
    provenanceAccounting,
    sourceSegments: [],
  };
}

export function projectCompanyKnowledgeDoclingMarkdown(
  result: CompanyKnowledgeDoclingResult,
): CompanyKnowledgeDoclingMarkdownProjection {
  const document = result.structuredDocument;
  if (
    !document ||
    result.validationIssues.some((issue) => STRUCTURE_ISSUES.has(issue))
  )
    return unprojectable(result);

  const fragments: ProjectionFragment[] = [];
  for (const ref of document.bodyChildren) {
    const fragment = renderItem(ref, document, new Set(), 0);
    if (!fragment) return unprojectable(result);
    fragments.push(fragment);
  }

  const projection = concatenate(fragments, '\n\n');
  const matchesCanonicalMarkdown = projection.text === result.markdown;
  if (!matchesCanonicalMarkdown)
    return {
      version: COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_PROJECTION_VERSION,
      projectedMarkdown: projection.text,
      projectionEquality: 'MISMATCH',
      provenanceStatus: result.provenanceStatus,
      mappingStatus: 'UNAVAILABLE',
      provenanceAccounting: accountForProvenance(
        document,
        new Set(),
        new Set(),
        false,
      ),
      sourceSegments: [],
    };

  const provenanceAccounting = accountForProvenance(
    document,
    projection.mappedAssertionKeys,
    projection.partiallyMappedAssertionKeys,
    true,
  );
  const mappingStatus: CompanyKnowledgeDoclingMarkdownMappingStatus =
    projection.sourceSegments.length === 0
      ? 'UNAVAILABLE'
      : result.provenanceStatus !== 'VERIFIED' ||
          provenanceAccounting.partiallyMappedAssertions > 0 ||
          provenanceAccounting.unmappableAssertions > 0 ||
          provenanceAccounting.outsideScopeAssertions > 0
        ? 'PARTIAL'
        : 'VERIFIED';

  return {
    version: COMPANY_KNOWLEDGE_DOCLING_MARKDOWN_PROJECTION_VERSION,
    projectedMarkdown: projection.text,
    projectionEquality: 'MATCH',
    provenanceStatus: result.provenanceStatus,
    mappingStatus,
    provenanceAccounting,
    sourceSegments: projection.sourceSegments,
  };
}
