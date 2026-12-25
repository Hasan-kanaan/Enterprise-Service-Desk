export interface CompanyKnowledgeFigureBlock {
  figureKey: string;
  startUtf16: number;
  endUtf16: number;
  description: string | null;
}

export class CompanyKnowledgeMarkdownMarkerError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(issues.join(' '));
    this.name = 'CompanyKnowledgeMarkdownMarkerError';
  }
}

const COMMENT = /<!--([\s\S]*?)-->/g;
const FIGURE_OPEN = /^figure:(fig-[1-9]\d*)(?: page=[1-9]\d*)?$/;
const PAGE_MARKER = /^page:[1-9]\d*$/;
const FIGURE_HEADING = /^\*\*Figure \d+\*\*/;
const DESCRIPTION_LABEL = /^Description:\s*/;
const INNER_TEXT_LABEL = /^Text in figure:/;

function unescapeMarkers(text: string): string {
  return text.replace(/&lt;!--/g, '<!--').replace(/--&gt;/g, '-->');
}

export function figureDescriptionFromBlock(body: string): string | null {
  const paragraphs = body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (paragraphs[0] && FIGURE_HEADING.test(paragraphs[0])) paragraphs.shift();

  let selected: string[];
  const labelled = paragraphs.findIndex((p) => DESCRIPTION_LABEL.test(p));
  if (labelled >= 0) {
    const rest = paragraphs.slice(labelled + 1);
    const stop = rest.findIndex((p) => INNER_TEXT_LABEL.test(p));
    selected = [
      paragraphs[labelled].replace(DESCRIPTION_LABEL, ''),
      ...(stop < 0 ? rest : rest.slice(0, stop)),
    ];
  } else {
    selected = paragraphs.filter((p) => !INNER_TEXT_LABEL.test(p));
  }

  const description = unescapeMarkers(selected.join('\n\n').trim());
  return description.length > 0 ? description : null;
}

export function parseCompanyKnowledgeFigureBlocks(
  text: string,
): CompanyKnowledgeFigureBlock[] {
  const issues: string[] = [];
  const blocks: CompanyKnowledgeFigureBlock[] = [];
  const seen = new Set<string>();
  let open: { figureKey: string; start: number; bodyStart: number } | null =
    null;

  for (const match of text.matchAll(COMMENT)) {
    const content = match[1].trim();
    const start = match.index;
    const end = start + match[0].length;

    if (content === '/figure') {
      if (!open) {
        issues.push('A closing figure marker has no opening marker.');
        continue;
      }
      blocks.push({
        figureKey: open.figureKey,
        startUtf16: open.start,
        endUtf16: end,
        description: figureDescriptionFromBlock(
          text.slice(open.bodyStart, start),
        ),
      });
      open = null;
      continue;
    }

    const figure = FIGURE_OPEN.exec(content);
    if (figure) {
      const figureKey = figure[1];
      if (open)
        issues.push(
          `Figure ${open.figureKey} is not closed before ${figureKey} starts.`,
        );
      if (seen.has(figureKey))
        issues.push(`Figure ${figureKey} appears more than once.`);
      seen.add(figureKey);
      open = { figureKey, start, bodyStart: end };
      continue;
    }

    if (/^\/?figure\b/i.test(content))
      issues.push(`Figure marker "<!--${match[1]}-->" is malformed.`);
    else if (/^page\b/i.test(content) && !PAGE_MARKER.test(content))
      issues.push(`Page marker "<!--${match[1]}-->" is malformed.`);
  }
  if (open) issues.push(`Figure ${open.figureKey} has no closing marker.`);

  if (issues.length > 0) throw new CompanyKnowledgeMarkdownMarkerError(issues);
  return blocks;
}

export function assertSameCompanyKnowledgeFigures(
  blocks: readonly CompanyKnowledgeFigureBlock[],
  expectedKeys: readonly string[],
): void {
  const found = new Set(blocks.map((block) => block.figureKey));
  const expected = new Set(expectedKeys);
  const issues = [
    ...expectedKeys
      .filter((key) => !found.has(key))
      .map((key) => `Figure ${key} is missing; keep its markers.`),
    ...[...found]
      .filter((key) => !expected.has(key))
      .map((key) => `Figure ${key} does not exist in this document.`),
  ];
  if (issues.length > 0) throw new CompanyKnowledgeMarkdownMarkerError(issues);
}
