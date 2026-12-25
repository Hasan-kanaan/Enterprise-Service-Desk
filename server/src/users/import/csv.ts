export class CsvError extends Error {}

const DELIMITERS = [',', ';', '\t'] as const;

/**
 * Picks the delimiter from the first line: the candidate that appears most
 * often outside quotes. Spreadsheet apps in many locales save ";" files.
 */
export function detectDelimiter(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && counts.has(char))
      counts.set(char, counts.get(char)! + 1);
  }
  let best: string = ',';
  for (const [d, n] of counts) if (n > counts.get(best)!) best = d;
  return best;
}

/**
 * RFC 4180 CSV: quoted fields may hold the delimiter, line breaks and ""
 * for a quote; CRLF, LF and CR line endings; a leading BOM is dropped.
 * Returns every line as an array of raw cell texts.
 */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"') {
      if (cell.trim() === '' && !wasQuoted) {
        cell = '';
        quoted = true;
        wasQuoted = true;
      } else cell += char;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
      wasQuoted = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      wasQuoted = false;
    } else cell += char;
  }
  if (quoted) throw new CsvError('A quoted value is never closed');
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
