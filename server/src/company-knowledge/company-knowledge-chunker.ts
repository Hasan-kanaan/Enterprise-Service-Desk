import { createHash } from 'node:crypto';

export const COMPANY_KNOWLEDGE_CHUNKER_ALGORITHM =
  'company-knowledge-markdown-sections';
export const COMPANY_KNOWLEDGE_CHUNKER_VERSION = 'v1';

export interface CompanyKnowledgeChunkerConfig {
  maxChars: number;
  maxOverlapChars: number;
}

export const DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG: CompanyKnowledgeChunkerConfig =
  { maxChars: 2000, maxOverlapChars: 400 };

export interface CompanyKnowledgeChunkDraft {
  ordinal: number;
  startUtf16: number;
  endUtf16: number;
  sectionPath: string[];
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
  figureKeys: string[];
}

type BlockKind = 'heading' | 'figure' | 'table' | 'code' | 'paragraph';

interface Block {
  kind: BlockKind;
  start: number;
  end: number;
  text: string;
  page: number | null;
  lastPage: number | null;
  headingLevel?: number;
  headingText?: string;
  figureKey?: string;
}

const PAGE_MARKER = /^<!--\s*page:([1-9]\d*)\s*-->$/;
const FIGURE_OPEN = /^<!--\s*figure:(fig-[1-9]\d*)(?:\s+page=[1-9]\d*)?\s*-->$/;
const FIGURE_CLOSE = /^<!--\s*\/figure\s*-->$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^(`{3,}|~{3,})/;

export function companyKnowledgeChunkerConfigHash(
  config: CompanyKnowledgeChunkerConfig,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        algorithm: COMPANY_KNOWLEDGE_CHUNKER_ALGORITHM,
        version: COMPANY_KNOWLEDGE_CHUNKER_VERSION,
        maxChars: config.maxChars,
        maxOverlapChars: config.maxOverlapChars,
      }),
    )
    .digest('hex');
}

function unescapeMarkers(text: string): string {
  return text.replace(/&lt;!--/g, '<!--').replace(/--&gt;/g, '-->');
}

interface Line {
  text: string;
  start: number;
  end: number;
}

function linesOf(markdown: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start <= markdown.length) {
    const newline = markdown.indexOf('\n', start);
    const end = newline < 0 ? markdown.length : newline;
    lines.push({
      text: markdown.slice(start, end).replace(/\r$/, ''),
      start,
      end,
    });
    if (newline < 0) break;
    start = newline + 1;
  }
  return lines;
}

function figureText(lines: readonly Line[]): string {
  return unescapeMarkers(
    lines
      .map((line) => line.text)
      .join('\n')
      .trim(),
  );
}

function blocksOf(markdown: string): Block[] {
  const lines = linesOf(markdown);
  const blocks: Block[] = [];
  let page: number | null = null;
  let index = 0;

  const push = (
    kind: BlockKind,
    from: Line,
    to: Line,
    text: string,
    extra: Partial<Block> = {},
  ) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    blocks.push({
      kind,
      start: from.start,
      end: to.end,
      text: trimmed,
      page,
      lastPage: page,
      ...extra,
    });
  };

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.text.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const pageMarker = PAGE_MARKER.exec(trimmed);
    if (pageMarker) {
      page = Number(pageMarker[1]);
      index += 1;
      continue;
    }

    const figureOpen = FIGURE_OPEN.exec(trimmed);
    if (figureOpen) {
      const startPage = page;
      const inner: Line[] = [];
      let close = index + 1;
      while (
        close < lines.length &&
        !FIGURE_CLOSE.test(lines[close].text.trim())
      ) {
        const innerPage = PAGE_MARKER.exec(lines[close].text.trim());
        if (innerPage) page = Number(innerPage[1]);
        else inner.push(lines[close]);
        close += 1;
      }
      const last = lines[Math.min(close, lines.length - 1)];
      blocks.push({
        kind: 'figure',
        start: line.start,
        end: last.end,
        text: figureText(inner),
        page: startPage,
        lastPage: page,
        figureKey: figureOpen[1],
      });
      index = close + 1;
      continue;
    }

    if (/^<!--[\s\S]*-->$/.test(trimmed)) {
      index += 1;
      continue;
    }

    const heading = HEADING.exec(trimmed);
    if (heading) {
      const headingText = unescapeMarkers(heading[2].trim());
      push('heading', line, line, unescapeMarkers(trimmed), {
        headingLevel: heading[1].length,
        headingText,
      });
      index += 1;
      continue;
    }

    const fence = FENCE.exec(trimmed);
    if (fence) {
      let close = index + 1;
      while (
        close < lines.length &&
        !lines[close].text.trim().startsWith(fence[1])
      )
        close += 1;
      const last = lines[Math.min(close, lines.length - 1)];
      push(
        'code',
        line,
        last,
        unescapeMarkers(markdown.slice(line.start, last.end)),
      );
      index = close + 1;
      continue;
    }

    if (trimmed.startsWith('|')) {
      let last = index;
      while (
        last + 1 < lines.length &&
        lines[last + 1].text.trim().startsWith('|')
      )
        last += 1;
      push(
        'table',
        line,
        lines[last],
        unescapeMarkers(markdown.slice(line.start, lines[last].end)),
      );
      index = last + 1;
      continue;
    }

    let last = index;
    while (last + 1 < lines.length) {
      const next = lines[last + 1].text.trim();
      if (
        !next ||
        PAGE_MARKER.test(next) ||
        FIGURE_OPEN.test(next) ||
        HEADING.test(next) ||
        FENCE.test(next) ||
        next.startsWith('|')
      )
        break;
      last += 1;
    }
    push(
      'paragraph',
      line,
      lines[last],
      unescapeMarkers(markdown.slice(line.start, lines[last].end)),
    );
    index = last + 1;
  }
  return blocks;
}

function splitTable(block: Block, maxChars: number): Block[] {
  const rows = block.text.split('\n');
  const separator = rows.findIndex((row) => /^\|\s*:?-{3,}/.test(row.trim()));
  const header = separator > 0 ? rows.slice(0, separator + 1) : [];
  const body = separator > 0 ? rows.slice(separator + 1) : rows;
  const parts: Block[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length === 0) return;
    parts.push({ ...block, text: [...header, ...current].join('\n') });
    current = [];
  };
  for (const row of body) {
    const size = [...header, ...current, row].join('\n').length;
    if (size > maxChars && current.length > 0) flush();
    current.push(row);
  }
  flush();
  return parts;
}

function splitParagraph(block: Block, maxChars: number): Block[] {
  const sentences = block.text.match(/[^.!?\n]+(?:[.!?]+|\n|$)\s*/g) ?? [
    block.text,
  ];
  const parts: Block[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) parts.push({ ...block, text: current.trim() });
    current = '';
  };
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      flush();
      for (let offset = 0; offset < sentence.length; offset += maxChars)
        parts.push({
          ...block,
          text: sentence.slice(offset, offset + maxChars).trim(),
        });
      continue;
    }
    if ((current + sentence).length > maxChars) flush();
    current += sentence;
  }
  flush();
  return parts.filter((part) => part.text.length > 0);
}

export function chunkCompanyKnowledgeMarkdown(
  markdown: string,
  config: CompanyKnowledgeChunkerConfig = DEFAULT_COMPANY_KNOWLEDGE_CHUNKER_CONFIG,
): CompanyKnowledgeChunkDraft[] {
  const chunks: CompanyKnowledgeChunkDraft[] = [];
  const headingStack: { level: number; text: string }[] = [];
  let current: Block[] = [];

  const path = () => headingStack.map((heading) => heading.text);
  let currentPath: string[] = [];

  const emit = (blocks: readonly Block[], sectionPath: string[]) => {
    const text = blocks
      .map((block) => block.text)
      .join('\n\n')
      .trim();
    if (!text) return;
    const pages = blocks.flatMap((block) =>
      [block.page, block.lastPage].filter(
        (page): page is number => page !== null,
      ),
    );
    chunks.push({
      ordinal: chunks.length + 1,
      startUtf16: Math.min(...blocks.map((block) => block.start)),
      endUtf16: Math.max(...blocks.map((block) => block.end)),
      sectionPath,
      text,
      pageStart: pages.length > 0 ? Math.min(...pages) : null,
      pageEnd: pages.length > 0 ? Math.max(...pages) : null,
      figureKeys: blocks.flatMap((block) =>
        block.figureKey ? [block.figureKey] : [],
      ),
    });
  };

  const size = (blocks: readonly Block[]) =>
    blocks.reduce((total, block) => total + block.text.length + 2, 0);

  const flush = (carryOverlap: boolean) => {
    const content = current.filter((block) => block.kind !== 'heading');
    if (content.length === 0) return;
    emit(current, currentPath);
    const last = current[current.length - 1];
    current =
      carryOverlap &&
      last.kind === 'paragraph' &&
      last.text.length <= config.maxOverlapChars &&
      current.length > 1
        ? [last]
        : [];
  };

  const add = (block: Block) => {
    if (current.length > 0 && size([...current, block]) > config.maxChars)
      flush(true);
    if (current.length === 0) currentPath = path();
    current.push(block);
  };

  for (const block of blocksOf(markdown)) {
    if (block.kind === 'heading') {
      flush(false);
      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1].level >= block.headingLevel!
      )
        headingStack.pop();
      headingStack.push({
        level: block.headingLevel!,
        text: block.headingText!,
      });
      current.push(block);
      currentPath = path();
      continue;
    }

    if (block.kind === 'figure') {
      flush(false);
      emit([...current, block], path());
      current = [];
      continue;
    }

    if (block.text.length > config.maxChars) {
      const parts =
        block.kind === 'table'
          ? splitTable(block, config.maxChars)
          : splitParagraph(block, config.maxChars);
      for (const part of parts) add(part);
      continue;
    }
    add(block);
  }
  flush(false);
  return chunks;
}
