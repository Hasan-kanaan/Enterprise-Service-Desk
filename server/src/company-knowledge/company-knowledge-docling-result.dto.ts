export type CompanyKnowledgeDoclingProvenanceStatus =
  'VERIFIED' | 'PARTIAL' | 'UNAVAILABLE';

export type CompanyKnowledgeDoclingItemKind =
  | 'TEXT'
  | 'TITLE'
  | 'SECTION_HEADER'
  | 'CODE'
  | 'GROUP'
  | 'LIST_GROUP'
  | 'UNSUPPORTED';

export interface CompanyKnowledgeDoclingBoundingBox {
  l: number;
  t: number;
  r: number;
  b: number;
  coordOrigin: 'TOPLEFT' | 'BOTTOMLEFT';
}

export interface CompanyKnowledgeDoclingProvenance {
  pageNumber: number;
  sourceCharStart: number;
  sourceCharEnd: number;
  boundingBox: CompanyKnowledgeDoclingBoundingBox;
  sourceTextBoundsStatus: 'VERIFIED' | 'UNVERIFIED';
}

export interface CompanyKnowledgeDoclingTable {
  rows: readonly (readonly string[])[];
}

export interface CompanyKnowledgeDoclingPicture {
  description?: string;
  classification?: string;
}

export interface CompanyKnowledgeDoclingItem {
  ref: string;
  collection: (typeof ITEM_COLLECTIONS)[number];
  parentRef?: string;
  label: string;
  kind: CompanyKnowledgeDoclingItemKind;
  contentLayer: string;
  children: readonly string[];
  provenance: readonly CompanyKnowledgeDoclingProvenance[];
  text?: string;
  level?: number;
  formatting: boolean;
  hyperlink: boolean;
  captions: boolean;
  captionRefs: readonly string[];
  metadata: boolean;
  enumerated?: boolean;
  table?: CompanyKnowledgeDoclingTable;
  picture?: CompanyKnowledgeDoclingPicture;
}

export interface CompanyKnowledgeDoclingStructuredDocument {
  bodyChildren: readonly string[];
  items: ReadonlyMap<string, CompanyKnowledgeDoclingItem>;
  pageNumbers: ReadonlySet<number>;
}

export interface CompanyKnowledgeDoclingResult {
  markdown: string;
  structuredDocument: CompanyKnowledgeDoclingStructuredDocument | null;
  provenanceStatus: CompanyKnowledgeDoclingProvenanceStatus;
  validationIssues: readonly string[];
}

type JsonRecord = Record<string, unknown>;

const ITEM_COLLECTIONS = [
  'groups',
  'texts',
  'pictures',
  'tables',
  'key_value_items',
  'form_items',
  'field_regions',
  'field_items',
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parseReference(value: unknown, allowBody = false): string | undefined {
  if (!isRecord(value) || typeof value['$ref'] !== 'string') return undefined;
  const ref = value['$ref'];
  return (allowBody && ref === '#/body') ||
    /^#\/(?:groups|texts|pictures|tables|key_value_items|form_items|field_regions|field_items)\/\d+$/.test(
      ref,
    )
    ? ref
    : undefined;
}

function classifyItem(
  collection: string,
  label: string,
): CompanyKnowledgeDoclingItemKind {
  if (collection === 'groups') {
    if (label === 'list' || label === 'ordered_list') return 'LIST_GROUP';
    if (label === 'inline') return 'UNSUPPORTED';
    return 'GROUP';
  }
  if (collection !== 'texts') return 'UNSUPPORTED';

  switch (label) {
    case 'title':
      return 'TITLE';
    case 'section_header':
      return 'SECTION_HEADER';
    case 'code':
      return 'CODE';
    case 'text':
    case 'paragraph':
      return 'TEXT';
    default:
      return 'UNSUPPORTED';
  }
}

function parseBoundingBox(
  value: unknown,
): CompanyKnowledgeDoclingBoundingBox | undefined {
  if (!isRecord(value)) return undefined;
  const { l, t, r, b } = value;
  const coordOrigin = value['coord_origin'];
  if (
    typeof l !== 'number' ||
    !Number.isFinite(l) ||
    typeof t !== 'number' ||
    !Number.isFinite(t) ||
    typeof r !== 'number' ||
    !Number.isFinite(r) ||
    typeof b !== 'number' ||
    !Number.isFinite(b) ||
    (coordOrigin !== 'TOPLEFT' && coordOrigin !== 'BOTTOMLEFT') ||
    l > r ||
    (coordOrigin === 'TOPLEFT' && t > b) ||
    (coordOrigin === 'BOTTOMLEFT' && b > t)
  )
    return undefined;

  return { l, t, r, b, coordOrigin };
}

function parsePages(value: unknown, issues: Set<string>): ReadonlySet<number> {
  if (!isRecord(value)) {
    issues.add('PAGES_INVALID');
    return new Set();
  }

  const pageNumbers = new Set<number>();
  for (const [key, page] of Object.entries(value)) {
    const pageNumber = Number(key);
    if (
      !/^[1-9]\d*$/.test(key) ||
      !isPositiveInteger(pageNumber) ||
      !isRecord(page) ||
      page['page_no'] !== pageNumber
    ) {
      issues.add('PAGE_INVALID');
      continue;
    }
    pageNumbers.add(pageNumber);
  }
  return pageNumbers;
}

function parseProvenance(
  value: unknown,
  pageNumbers: ReadonlySet<number>,
  sourceText: string | undefined,
  issues: Set<string>,
): CompanyKnowledgeDoclingProvenance[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.add('PROVENANCE_INVALID');
    return [];
  }

  const sourceCodePointLength =
    sourceText === undefined ? undefined : Array.from(sourceText).length;
  const valid: CompanyKnowledgeDoclingProvenance[] = [];
  for (const assertion of value) {
    if (!isRecord(assertion)) {
      issues.add('PROVENANCE_INVALID');
      continue;
    }
    const pageNumber = assertion['page_no'];
    const charspan = assertion['charspan'];
    const boundingBox = parseBoundingBox(assertion['bbox']);
    if (
      !isPositiveInteger(pageNumber) ||
      !pageNumbers.has(pageNumber) ||
      !Array.isArray(charspan) ||
      charspan.length !== 2 ||
      !isNonNegativeInteger(charspan[0]) ||
      !isNonNegativeInteger(charspan[1]) ||
      charspan[1] < charspan[0] ||
      (sourceText !== undefined && charspan[1] === charspan[0]) ||
      (sourceCodePointLength !== undefined &&
        charspan[1] > sourceCodePointLength) ||
      !boundingBox
    ) {
      issues.add('PROVENANCE_INVALID');
      continue;
    }
    valid.push({
      pageNumber,
      sourceCharStart: charspan[0],
      sourceCharEnd: charspan[1],
      boundingBox,
      sourceTextBoundsStatus:
        sourceCodePointLength === undefined ? 'UNVERIFIED' : 'VERIFIED',
    });
  }
  return valid;
}

const MAX_TABLE_CELLS = 100_000;
const MAX_TEXT_FIELD_LENGTH = 100_000;

function boundedText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= MAX_TEXT_FIELD_LENGTH
    ? value
    : undefined;
}

function parseTable(
  value: unknown,
  issues: Set<string>,
): CompanyKnowledgeDoclingTable | undefined {
  if (value === undefined || value === null) return undefined;
  const numRows = isRecord(value) ? value['num_rows'] : undefined;
  const numCols = isRecord(value) ? value['num_cols'] : undefined;
  const cells = isRecord(value) ? value['table_cells'] : undefined;
  if (
    !isNonNegativeInteger(numRows) ||
    !isNonNegativeInteger(numCols) ||
    numRows * numCols > MAX_TABLE_CELLS ||
    !Array.isArray(cells)
  ) {
    issues.add('TABLE_DATA_INVALID');
    return undefined;
  }
  if (numRows === 0 || numCols === 0) return undefined;

  const rows = Array.from({ length: numRows }, () =>
    Array.from({ length: numCols }, () => ''),
  );
  for (const cell of cells) {
    const text = isRecord(cell) ? boundedText(cell['text']) : undefined;
    const rowStart = isRecord(cell) ? cell['start_row_offset_idx'] : undefined;
    const rowEnd = isRecord(cell) ? cell['end_row_offset_idx'] : undefined;
    const colStart = isRecord(cell) ? cell['start_col_offset_idx'] : undefined;
    const colEnd = isRecord(cell) ? cell['end_col_offset_idx'] : undefined;
    if (
      text === undefined ||
      !isNonNegativeInteger(rowStart) ||
      !isNonNegativeInteger(rowEnd) ||
      !isNonNegativeInteger(colStart) ||
      !isNonNegativeInteger(colEnd) ||
      rowEnd <= rowStart ||
      colEnd <= colStart ||
      rowEnd > numRows ||
      colEnd > numCols
    ) {
      issues.add('TABLE_DATA_INVALID');
      return undefined;
    }
    for (let row = rowStart; row < rowEnd; row += 1)
      for (let col = colStart; col < colEnd; col += 1) rows[row][col] = text;
  }
  return { rows };
}

function firstClassName(predictions: unknown): string | undefined {
  if (!Array.isArray(predictions)) return undefined;
  const first: unknown = predictions[0];
  if (!isRecord(first)) return undefined;
  const name = boundedText(first['class_name']);
  return name?.trim() ? name.trim() : undefined;
}

function parsePicture(rawItem: JsonRecord): CompanyKnowledgeDoclingPicture {
  const picture: CompanyKnowledgeDoclingPicture = {};
  const meta = rawItem['meta'];
  if (isRecord(meta)) {
    const description = meta['description'];
    const text = isRecord(description)
      ? boundedText(description['text'])
      : undefined;
    if (text?.trim()) picture.description = text.trim();
    const classification = meta['classification'];
    const className = isRecord(classification)
      ? firstClassName(classification['predictions'])
      : undefined;
    if (className) picture.classification = className;
  }
  const annotations = rawItem['annotations'];
  if (Array.isArray(annotations)) {
    for (const annotation of annotations) {
      if (!isRecord(annotation)) continue;
      if (annotation['kind'] === 'description' && !picture.description) {
        const text = boundedText(annotation['text']);
        if (text?.trim()) picture.description = text.trim();
      }
      if (annotation['kind'] === 'classification' && !picture.classification) {
        const className = firstClassName(annotation['predicted_classes']);
        if (className) picture.classification = className;
      }
    }
  }
  return picture;
}

function parseCaptionRefs(value: unknown, issues: Set<string>): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.add('ITEM_CAPTIONS_INVALID');
    return [];
  }
  return value.flatMap((caption) => {
    const ref = parseReference(caption);
    if (!ref) issues.add('ITEM_REFERENCE_INVALID');
    return ref ? [ref] : [];
  });
}

function unavailableResult(
  markdown: string,
  issue: string,
): CompanyKnowledgeDoclingResult {
  return {
    markdown,
    structuredDocument: null,
    provenanceStatus: 'UNAVAILABLE',
    validationIssues: [issue],
  };
}

export class CompanyKnowledgeDoclingResultValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CompanyKnowledgeDoclingResultValidationError';
  }
}

export function parseCompanyKnowledgeDoclingResult(
  value: unknown,
): CompanyKnowledgeDoclingResult {
  if (!isRecord(value) || typeof value['md_content'] !== 'string')
    throw new CompanyKnowledgeDoclingResultValidationError(
      'Docling result is missing Markdown content',
    );

  const markdown = value['md_content'];
  const jsonDocument = value['json_content'];
  if (
    !isRecord(jsonDocument) ||
    jsonDocument['schema_name'] !== 'DoclingDocument' ||
    !isRecord(jsonDocument['body'])
  )
    return unavailableResult(markdown, 'STRUCTURED_DOCUMENT_INVALID');

  const issues = new Set<string>();
  const pageNumbers = parsePages(jsonDocument['pages'], issues);
  const itemIndex = new Map<string, CompanyKnowledgeDoclingItem>();
  const parentReferences: string[] = [];
  let validProvenanceCount = 0;

  for (const collection of ITEM_COLLECTIONS) {
    const rawItems = jsonDocument[collection];
    if (rawItems === undefined) continue;
    if (!Array.isArray(rawItems)) {
      issues.add('ITEM_COLLECTION_INVALID');
      continue;
    }

    rawItems.forEach((rawItem, index) => {
      const expectedRef = `#/${collection}/${index}`;
      if (!isRecord(rawItem) || rawItem['self_ref'] !== expectedRef) {
        issues.add('ITEM_REFERENCE_INVALID');
        return;
      }

      const label = rawItem['label'];
      if (typeof label !== 'string') {
        issues.add('ITEM_LABEL_INVALID');
        return;
      }
      const rawChildren = rawItem['children'];
      let children: string[] = [];
      if (rawChildren !== undefined) {
        if (!Array.isArray(rawChildren)) {
          issues.add('ITEM_CHILDREN_INVALID');
        } else {
          children = rawChildren.flatMap((child) => {
            const ref = parseReference(child);
            if (!ref) issues.add('ITEM_REFERENCE_INVALID');
            return ref ? [ref] : [];
          });
        }
      }

      const text = rawItem['text'];
      const sourceText =
        collection === 'texts' && typeof text === 'string' ? text : undefined;
      const provenance = parseProvenance(
        rawItem['prov'],
        pageNumbers,
        sourceText,
        issues,
      );
      validProvenanceCount += provenance.length;
      if (collection !== 'groups' && provenance.length === 0)
        issues.add('ITEM_PROVENANCE_MISSING');
      const kind = classifyItem(collection, label);

      let resolvedKind = kind;
      if (
        (kind === 'TEXT' ||
          kind === 'TITLE' ||
          kind === 'SECTION_HEADER' ||
          kind === 'CODE') &&
        typeof text !== 'string'
      ) {
        issues.add('ITEM_TEXT_INVALID');
        resolvedKind = 'UNSUPPORTED';
      }

      const rawParent = rawItem['parent'];
      const parentRef = isRecord(rawParent)
        ? parseReference(rawParent, true)
        : undefined;
      if (
        rawParent !== undefined &&
        rawParent !== null &&
        parentRef === undefined
      ) {
        issues.add('ITEM_REFERENCE_INVALID');
      } else if (parentRef !== undefined && parentRef !== '#/body')
        parentReferences.push(parentRef);

      const contentLayer = rawItem['content_layer'];
      if (contentLayer !== undefined && typeof contentLayer !== 'string')
        issues.add('ITEM_CONTENT_LAYER_INVALID');
      const level = rawItem['level'];
      if (
        resolvedKind === 'SECTION_HEADER' &&
        level !== undefined &&
        (!isPositiveInteger(level) || level > 100)
      ) {
        issues.add('ITEM_LEVEL_INVALID');
        resolvedKind = 'UNSUPPORTED';
      }

      const captionRefs = parseCaptionRefs(rawItem['captions'], issues);
      const table =
        collection === 'tables'
          ? parseTable(rawItem['data'], issues)
          : undefined;
      const picture =
        collection === 'pictures' ? parsePicture(rawItem) : undefined;
      const enumerated = rawItem['enumerated'];

      const item: CompanyKnowledgeDoclingItem = {
        ref: expectedRef,
        collection,
        ...(parentRef === undefined ? {} : { parentRef }),
        label,
        kind: resolvedKind,
        contentLayer:
          typeof contentLayer === 'string'
            ? contentLayer
            : contentLayer === undefined
              ? 'body'
              : 'invalid',
        children,
        provenance,
        ...(typeof text === 'string' ? { text } : {}),
        ...(isPositiveInteger(level) ? { level } : {}),
        formatting:
          rawItem['formatting'] !== undefined && rawItem['formatting'] !== null,
        hyperlink:
          rawItem['hyperlink'] !== undefined && rawItem['hyperlink'] !== null,
        captions:
          Array.isArray(rawItem['captions']) && rawItem['captions'].length > 0,
        captionRefs,
        metadata: rawItem['meta'] !== undefined && rawItem['meta'] !== null,
        ...(label === 'list_item' && typeof enumerated === 'boolean'
          ? { enumerated }
          : {}),
        ...(table ? { table } : {}),
        ...(picture ? { picture } : {}),
      };
      if (itemIndex.has(expectedRef)) {
        issues.add('ITEM_REFERENCE_DUPLICATE');
        return;
      }
      itemIndex.set(expectedRef, item);
    });
  }

  const rawBodyChildren = jsonDocument['body']['children'];
  let bodyChildren: string[] = [];
  if (!Array.isArray(rawBodyChildren)) {
    issues.add('BODY_CHILDREN_INVALID');
  } else {
    bodyChildren = rawBodyChildren.flatMap((child) => {
      const ref = parseReference(child);
      if (!ref || !itemIndex.has(ref)) issues.add('BODY_REFERENCE_INVALID');
      return ref && itemIndex.has(ref) ? [ref] : [];
    });
  }

  for (const item of itemIndex.values()) {
    for (const childRef of [...item.children, ...item.captionRefs]) {
      if (!itemIndex.has(childRef)) issues.add('ITEM_REFERENCE_UNRESOLVED');
    }
  }
  for (const parentRef of parentReferences) {
    if (!itemIndex.has(parentRef)) issues.add('ITEM_REFERENCE_UNRESOLVED');
  }

  if (validProvenanceCount === 0) issues.add('PROVENANCE_UNAVAILABLE');
  const provenanceStatus: CompanyKnowledgeDoclingProvenanceStatus =
    validProvenanceCount === 0
      ? 'UNAVAILABLE'
      : issues.size > 0
        ? 'PARTIAL'
        : 'VERIFIED';

  return {
    markdown,
    structuredDocument: {
      bodyChildren,
      items: itemIndex,
      pageNumbers,
    },
    provenanceStatus,
    validationIssues: [...issues],
  };
}
